import { NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  afterRenderEffect,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  contentChildren,
  DestroyRef,
  DOCUMENT,
  effect,
  ElementRef,
  EmbeddedViewRef,
  inject,
  Injector,
  input,
  output,
  Renderer2,
  signal,
  TemplateRef,
  untracked,
  viewChild,
  ViewContainerRef,
  ViewEncapsulation,
} from '@angular/core';
import { generateUniqueId, shipComponentClasses, ShipColor } from '@ship-ui/core';
import { ShipA11yKeybindingsService } from '@ship-ui/core/ship-a11y-keybindings';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import {
  allStacks,
  clampRect,
  ShipWindowFloat,
  ShipWindowLayout,
  ShipWindowRect,
  ShipWindowLayoutState,
  ShipWindowMode,
  ShipWindowSplit,
  ShipWindowStack,
  ShipWindowTree,
  ShipWindowZone,
  stacksOf,
} from './ship-window-layout';

/**
 * A window inside `sh-window-manager`. Elements marked `tab` (`<ng-container tab>` or a wrapper such as
 * `<div tab>`) are projected into the window's tab; everything else is the window's content. The manager renders both once and moves them between regions, so state inside
 * a window (inputs, scroll, a playing video) survives being dragged, docked or maximized.
 *
 * ```html
 * <sh-window id="editor">
 *   <ng-container tab><sh-icon>code</sh-icon> Editor</ng-container>
 *   <my-editor />
 * </sh-window>
 * ```
 */
@Component({
  selector: 'sh-window',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-template #tab>
      <ng-content select="[tab]">{{ label() || id() }}</ng-content>
    </ng-template>
    <ng-template #body><ng-content /></ng-template>
  `,
})
export class ShipWindow {
  /** Unique id of the window, used by the layout and its commands (`open`, `close`, `move`). */
  id = input.required<string>();
  /** Accessible name of the window, and its tab's text when no `tab` content is given. Falls back to the tab's text. */
  label = input<string>('');
  /** Whether this window shows a close control (and closes on Delete or middle-click). */
  closable = input(true, { transform: booleanAttribute });

  /** @internal */
  readonly tabTemplate = viewChild.required<TemplateRef<unknown>>('tab');
  /** @internal */
  readonly bodyTemplate = viewChild.required<TemplateRef<unknown>>('body');
}

type Direction = 'left' | 'right' | 'up' | 'down';
type DropTarget =
  | { kind: 'stack'; stackId: string; zone: ShipWindowZone | 'tabs'; index?: number; x?: number }
  | { kind: 'edge'; zone: ShipWindowZone }
  | { kind: 'gap'; splitId: string; index: number }
  | { kind: 'float'; rect: ShipWindowRect };
type DragState = { windowId: string; x: number; y: number };
type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
type WindowView = {
  win: ShipWindow;
  views: EmbeddedViewRef<unknown>[];
  panel: HTMLElement;
  tab: HTMLElement;
};

const DRAG_THRESHOLD = 5;
const LONG_PRESS_MS = 300;
const LONG_PRESS_SLOP = 8;
const RESIZE_STEP = 0.05;
const DOCK_EDGE = 0.25;
const OUTER_EDGE_PX = 16;
const NUDGE = 0.05;
const TEAR_SIZE = { w: 0.4, h: 0.5 };

/** Ids come from user layouts (`initial`, storage), so they are escaped before going into a selector. */
const cssEscape = (value: string) =>
  typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(value) : value.replace(/["\\]/g, '\\$&');

/** Text a screen reader would read out of `el`, skipping `aria-hidden` parts such as icon ligatures. */
function readableText(el: Element): string {
  let out = '';
  for (const node of el.childNodes) {
    if (node.nodeType === 3) out += node.textContent;
    else if (node.nodeType === 1 && (node as Element).getAttribute('aria-hidden') !== 'true')
      out += readableText(node as Element);
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** A structural key of the rendered tree: changes when regions are created, destroyed or reparented. */
function shapeOf(node: ShipWindowTree | null): string {
  if (!node) return '-';
  return node.type === 'stack' ? node.id : `${node.type}:${node.id}(${node.children.map(shapeOf).join(',')})`;
}

/**
 * A window manager. Declare windows with `<sh-window>` and pick a `mode`: browser-style `tabs`,
 * a locked tiling `grid`, a rearrangeable `grid-move`, or full `dock`ing (drag a tab onto a region's edge to
 * split it, onto its centre or tab strip to group it, onto the manager's edge to dock full length, or drag it
 * into its own body or out of the manager to undock it as a floating window). Floating windows move by their
 * header, resize by their edges and dock back by being dropped on a region. Gutters resize by pointer or
 * keyboard, a double-click on a tab maximizes its window, and the layout is plain JSON you can drive and
 * persist with `createWindowLayout()`.
 */
@Component({
  selector: 'sh-window-manager',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, ShipIcon],
  templateUrl: './ship-window-manager.html',
  styleUrl: './ship-window-manager.scss',
  host: {
    '[class]': 'hostClasses()',
    '[attr.data-mode]': 'mode()',
    '[class.dragging]': 'drag() !== null',
    '[class.float-moving]': 'movingFloat() !== null',
    '[class.maximized]': 'layoutRef().maximized() !== null',
    // The client layout can differ from the server's (a layout restored from storage), and window
    // content is created in the browser only, so this subtree is rendered fresh instead of hydrated.
    ngSkipHydration: 'true',
    '(focusin)': 'onFocusIn($event)',
    '(keydown)': 'onHostKeydown($event)',
  },
})
export class ShipWindowManager {
  #el = inject<ElementRef<HTMLElement>>(ElementRef);
  #doc = inject(DOCUMENT);
  #renderer = inject(Renderer2);
  #injector = inject(Injector);
  #keys = inject(ShipA11yKeybindingsService);
  #uid = 'wm' + generateUniqueId();

  /** Layout strategy. Changing it rearranges the open windows into the new mode's default shape. */
  mode = input<ShipWindowMode>('dock');
  /** A layout controller from `createWindowLayout()`, to drive or persist the layout. Optional. */
  layout = input<ShipWindowLayout | null>(null);
  /** Show close controls on tabs. A window can opt out with `closable="false"`. */
  closable = input(true, { transform: booleanAttribute });
  /** The smallest share (0–1) a region can be resized down to, relative to its neighbour pair. */
  minSize = input(0.1);
  /** Show the float / dock and maximize buttons at the end of each tab strip. */
  actions = input(true, { transform: booleanAttribute });
  /** Colour of the focused region's tab indicator, drop previews and gutters. */
  color = input<ShipColor | null>(null);

  /** Emitted after a window was closed from its tab. */
  windowClose = output<string>();
  /** Emitted whenever the layout changes (move, resize, open, close, maximize). */
  layoutChange = output<ShipWindowLayoutState>();

  protected hostClasses = shipComponentClasses('windowManager', { color: this.color });

  protected windowRefs = contentChildren(ShipWindow);
  #byId = computed(() => new Map(this.windowRefs().map((w) => [w.id(), w])));

  #ownLayout = new ShipWindowLayout();
  /** The controller in use: the `layout` input, or the manager's own. */
  readonly layoutRef = computed(() => this.layout() ?? this.#ownLayout);

  /** The tree being drawn: the whole layout, or only the maximized window's region. */
  protected renderRoot = computed<ShipWindowTree | null>(() => {
    const layout = this.layoutRef();
    const max = layout.maximized();
    return (max && layout.stackOf(max)) || layout.root();
  });

  /** Floating regions to draw (none while a window is maximized). */
  protected floats = computed<ShipWindowFloat[]>(() => {
    const layout = this.layoutRef();
    return layout.maximized() ? [] : layout.floating();
  });

  #renderedStacks = computed(() => [...stacksOf(this.renderRoot()), ...this.floats().map((f) => f.stack)]);

  protected readonly resizeDirs: ResizeDir[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
  protected movable = computed(() => this.mode() !== 'grid');
  protected canFloat = computed(() => this.mode() === 'dock');
  protected drag = signal<DragState | null>(null);
  protected dropTarget = signal<DropTarget | null>(null);
  /** The floating region being moved: it lets the pointer through so the drop target under it is found. */
  protected movingFloat = signal<string | null>(null);

  #views = new Map<string, WindowView>();
  #viewsVersion = signal(0);
  #ready = signal(false);
  private parking = viewChild.required<ElementRef<HTMLElement>>('parking');
  private viewHost = viewChild.required('views', { read: ViewContainerRef });
  private ghostSlot = viewChild<ElementRef<HTMLElement>>('ghost');

  constructor() {
    // Keep the layout in step with the declared windows and the mode.
    effect(() => {
      const ids = [...new Set(this.windowRefs().map((w) => w.id()))];
      const mode = this.mode();
      const layout = this.layoutRef();
      untracked(() => layout.sync(ids, mode));
    });

    let first = true;
    effect(() => {
      const state = this.layoutRef().state();
      if (first) {
        first = false;
        return;
      }
      untracked(() => this.layoutChange.emit(state));
    });

    // Window content is created in the browser only, once per window, and then moved around.
    afterNextRender(() => this.#ready.set(true));
    effect(() => {
      if (!this.#ready()) return;
      const refs = this.windowRefs().map((w) => [w.id(), w] as const);
      untracked(() => this.#syncViews(refs));
    });

    // Before Angular redraws regions, park every panel so a destroyed region does not take one with it.
    effect(() => {
      shapeOf(this.renderRoot());
      this.floats()
        .map((f) => f.stack.id)
        .join();
      untracked(() =>
        this.#views.forEach(({ panel, tab }) => {
          this.#place(this.parking().nativeElement, panel);
          this.#place(this.parking().nativeElement, tab);
        })
      );
    });

    // After each render, put every open window's panel into its region's body.
    afterRenderEffect(() => {
      this.#viewsVersion();
      const stacks = this.#renderedStacks();
      const host = this.#el.nativeElement;
      const shown = new Set<string>();
      for (const stack of stacks) {
        const body = host.querySelector<HTMLElement>(`[data-body="${cssEscape(stack.id)}"]`);
        if (!body) continue;
        for (const id of stack.windows) {
          const entry = this.#views.get(id);
          if (!entry) continue;
          shown.add(id);
          if (entry.panel.parentElement !== body) this.#place(body, entry.panel);
          entry.panel.hidden = id !== stack.active;
          const slot = host.querySelector<HTMLElement>(`[data-tab-slot="${cssEscape(this.tabId(id))}"]`);
          if (slot && entry.tab.parentElement !== slot) this.#place(slot, entry.tab);
        }
      }
      const parking = this.parking().nativeElement;
      this.#views.forEach(({ panel, tab }, id) => {
        if (shown.has(id)) return;
        if (panel.parentElement !== parking) this.#place(parking, panel);
        if (tab.parentElement !== parking) this.#place(parking, tab);
      });
    });

    // The drag ghost shows a copy of the dragged window's tab content.
    afterRenderEffect(() => {
      const id = this.drag()?.windowId;
      const ghost = this.ghostSlot()?.nativeElement;
      if (!id || !ghost) return;
      const tab = this.#views.get(id)?.tab;
      if (tab && !ghost.hasChildNodes()) ghost.append(...[...tab.childNodes].map((n) => n.cloneNode(true)));
    });

    inject(DestroyRef).onDestroy(() => this.#endSession?.());
  }

  // --- template helpers ------------------------------------------------------------------------

  protected win(id: string): ShipWindow | undefined {
    return this.#byId().get(id);
  }

  protected tabId(id: string) {
    return `${this.#uid}-tab-${id.replace(/[^\w-]/g, '_')}`;
  }

  protected panelId(id: string) {
    return `${this.#uid}-panel-${id.replace(/[^\w-]/g, '_')}`;
  }

  protected isClosable(id: string) {
    return this.closable() && (this.win(id)?.closable() ?? true);
  }

  protected isFloat(stack: ShipWindowStack) {
    return this.layoutRef()
      .floating()
      .some((f) => f.stack.id === stack.id);
  }

  protected isMaximized(stack: ShipWindowStack) {
    return this.layoutRef().maximized() === stack.active;
  }

  /** The window's accessible name: its `label`, else the text of its tab content, else its id. */
  protected titleOf(id: string) {
    this.#viewsVersion();
    const tab = this.#views.get(id)?.tab;
    return this.win(id)?.label() || (tab && readableText(tab)) || id;
  }

  protected isFocusedStack(stack: ShipWindowStack) {
    const focused = this.layoutRef().focused();
    return !!focused && stack.windows.includes(focused);
  }

  protected gutterValue(split: ShipWindowSplit, i: number) {
    const pair = split.sizes[i] + split.sizes[i + 1];
    return Math.round((split.sizes[i] / pair) * 100);
  }

  // --- window views ----------------------------------------------------------------------------

  #syncViews(refs: (readonly [string, ShipWindow])[]) {
    const wanted = new Map(refs);
    for (const [id, entry] of this.#views) {
      if (wanted.get(id) === entry.win) continue;
      entry.views.forEach((v) => v.destroy());
      entry.panel.remove();
      entry.tab.remove();
      this.#views.delete(id);
    }
    for (const [id, win] of wanted) {
      if (this.#views.has(id)) continue;
      const panel: HTMLElement = this.#renderer.createElement('div');
      this.#renderer.addClass(panel, 'sh-window-panel');
      this.#renderer.setAttribute(panel, 'role', 'tabpanel');
      this.#renderer.setAttribute(panel, 'tabindex', '0');
      this.#renderer.setAttribute(panel, 'id', this.panelId(id));
      this.#renderer.setAttribute(panel, 'aria-labelledby', this.tabId(id));
      this.#renderer.setAttribute(panel, 'data-window', id);
      const tab: HTMLElement = this.#renderer.createElement('span');
      this.#renderer.addClass(tab, 'sh-window-tab-content');
      const views = [this.#render(win.bodyTemplate(), panel), this.#render(win.tabTemplate(), tab)];
      this.#place(this.parking().nativeElement, panel);
      this.#place(this.parking().nativeElement, tab);
      this.#views.set(id, { win, views, panel, tab });
    }
    this.#viewsVersion.update((v) => v + 1);
  }

  #render(tpl: TemplateRef<unknown>, into: HTMLElement) {
    const view = this.viewHost().createEmbeddedView(tpl);
    view.detectChanges();
    for (const node of view.rootNodes) into.appendChild(node);
    return view;
  }

  /** Move a panel or tab content, keeping iframes, media and focus alive where the browser supports `moveBefore`. */
  #place(parent: HTMLElement, panel: HTMLElement) {
    const p = parent as HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void };
    if (p.moveBefore && parent.isConnected && panel.isConnected) {
      try {
        p.moveBefore(panel, null);
        return;
      } catch {
        // Fall through to a plain move.
      }
    }
    parent.appendChild(panel);
  }

  // --- tabs ------------------------------------------------------------------------------------

  protected onTabClick(id: string) {
    this.layoutRef().focus(id);
  }

  protected async closeWindow(id: string, refocus = false) {
    const layout = this.layoutRef();
    const stack = layout.stackOf(id);
    const closed = await layout.close(id);
    if (!closed) return;
    this.windowClose.emit(id);
    if (refocus && stack) {
      const next = layout.stackOf(stack.windows.find((w) => w !== id) ?? '')?.active;
      if (next) this.#focusTab(next);
    }
  }

  protected onTabAuxClick(event: MouseEvent, id: string) {
    if (event.button !== 1 || !this.isClosable(id)) return;
    event.preventDefault();
    void this.closeWindow(id);
  }

  protected onTabKeydown(event: KeyboardEvent, stack: ShipWindowStack, id: string) {
    const k = this.#keys;
    const layout = this.layoutRef();
    const windows = stack.windows;
    const at = windows.indexOf(id);
    const dir = (['left', 'right', 'up', 'down'] as const).find((d) => k.matches(event, `window-manager.move-${d}`));

    if (dir) {
      if (this.movable()) this.#moveByKey(id, dir);
    } else if (k.matches(event, 'window-manager.next-tab')) {
      this.#activateTab(windows[(at + 1) % windows.length]);
    } else if (k.matches(event, 'window-manager.prev-tab')) {
      this.#activateTab(windows[(at - 1 + windows.length) % windows.length]);
    } else if (k.matches(event, 'window-manager.first-tab')) {
      this.#activateTab(windows[0]);
    } else if (k.matches(event, 'window-manager.last-tab')) {
      this.#activateTab(windows[windows.length - 1]);
    } else if (k.matches(event, 'window-manager.close') && this.isClosable(id)) {
      void this.closeWindow(id, true);
    } else if (k.matches(event, 'window-manager.maximize')) {
      layout.toggleMaximize(id);
      this.#focusTab(id);
    } else if (k.matches(event, 'window-manager.float') && this.canFloat()) {
      layout.toggleFloat(id);
      this.#focusTab(id);
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  #activateTab(id: string) {
    this.layoutRef().focus(id);
    this.#focusTab(id);
  }

  #focusTab(id: string) {
    afterNextRender(() => this.#doc.getElementById(this.tabId(id))?.focus(), { injector: this.#injector });
  }

  /** Alt+Shift+Arrow: reorder in `tabs`, swap with the neighbouring tile in `grid-move`, dock into the neighbour in `dock`. */
  #moveByKey(id: string, dir: Direction) {
    const layout = this.layoutRef();
    const stack = layout.stackOf(id);
    if (!stack) return;
    const mode = this.mode();

    const float = layout.floating().find((f) => f.stack.id === stack.id);
    if (float) {
      // A floating window nudges around; past the manager's edge it docks there.
      const dx = dir === 'left' ? -NUDGE : dir === 'right' ? NUDGE : 0;
      const dy = dir === 'up' ? -NUDGE : dir === 'down' ? NUDGE : 0;
      const atEdge =
        (dx < 0 && float.x <= 0) ||
        (dx > 0 && float.x + float.w >= 1) ||
        (dy < 0 && float.y <= 0) ||
        (dy > 0 && float.y + float.h >= 1);
      if (atEdge)
        layout.moveStack(stack.id, null, ({ left: 'left', right: 'right', up: 'top', down: 'bottom' } as const)[dir]);
      else layout.moveFloat(stack.id, { x: float.x + dx, y: float.y + dy });
    } else if (mode === 'tabs') {
      const at = stack.windows.indexOf(id);
      if (dir === 'left' && at > 0) layout.moveToStack(id, stack.id, 'center', at - 1);
      if (dir === 'right' && at < stack.windows.length - 1) layout.moveToStack(id, stack.id, 'center', at + 2);
    } else {
      const neighbour = this.#neighbourStack(stack.id, dir);
      if (neighbour) layout.moveToStack(id, neighbour, 'center');
      else if (mode === 'dock' && stack.windows.length > 1) {
        const zone = ({ left: 'left', right: 'right', up: 'top', down: 'bottom' } as const)[dir];
        layout.moveToStack(id, stack.id, zone);
      }
    }
    this.#focusTab(id);
  }

  /** The region nearest to `stackId` in a direction, measured between region centres. */
  #neighbourStack(stackId: string, dir: Direction): string | null {
    const host = this.#el.nativeElement;
    const from = host.querySelector(`[data-stack="${cssEscape(stackId)}"]`)?.getBoundingClientRect();
    if (!from) return null;
    const cx = from.left + from.width / 2;
    const cy = from.top + from.height / 2;
    let best: string | null = null;
    let bestScore = Infinity;
    host.querySelectorAll<HTMLElement>('.sh-window-docked [data-stack]').forEach((el) => {
      const id = el.dataset['stack']!;
      if (id === stackId) return;
      const r = el.getBoundingClientRect();
      const dx = r.left + r.width / 2 - cx;
      const dy = r.top + r.height / 2 - cy;
      const along = dir === 'left' ? -dx : dir === 'right' ? dx : dir === 'up' ? -dy : dy;
      const across = dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx);
      if (along <= 1) return;
      const score = along + across * 2;
      if (score < bestScore) {
        bestScore = score;
        best = id;
      }
    });
    return best;
  }

  // --- host ------------------------------------------------------------------------------------

  protected onFocusIn(event: FocusEvent) {
    const panel = (event.target as HTMLElement | null)?.closest<HTMLElement>('.sh-window-panel');
    const id = panel?.dataset['window'];
    if (!id || !this.#el.nativeElement.contains(panel)) return;
    const layout = this.layoutRef();
    if (layout.focused() !== id) layout.focus(id);
  }

  protected onHostKeydown(event: KeyboardEvent) {
    if (event.defaultPrevented) return;
    // Escape inside a window belongs to that window's content (a popover, a search field).
    if ((event.target as HTMLElement | null)?.closest('.sh-window-panel')) return;
    const layout = this.layoutRef();
    if (layout.maximized() && this.#keys.matches(event, 'window-manager.restore')) {
      const id = layout.maximized()!;
      layout.maximize(null);
      if (this.#doc.activeElement?.closest('.sh-window-tab')) this.#focusTab(id);
      event.preventDefault();
    }
  }

  // --- gutters ---------------------------------------------------------------------------------

  protected onGutterPointerDown(event: PointerEvent, split: ShipWindowSplit, index: number) {
    if (event.button !== 0) return;
    event.preventDefault();
    const gutter = event.currentTarget as HTMLElement;
    gutter.setPointerCapture?.(event.pointerId);
    gutter.focus({ preventScroll: true });
    const horizontal = split.type === 'row';
    const splitEl = gutter.parentElement!;
    const gutters = splitEl.querySelectorAll(':scope > .sh-window-gutter');
    const gutterPx = gutters.length ? gutters[0].getBoundingClientRect()[horizontal ? 'width' : 'height'] : 0;
    const total = (horizontal ? splitEl.clientWidth : splitEl.clientHeight) - gutterPx * gutters.length;
    const start = horizontal ? event.clientX : event.clientY;
    const startSize = split.sizes[index];
    const layout = this.layoutRef();

    this.#session(
      {
        move: (ev) => {
          const delta = (horizontal ? ev.clientX : ev.clientY) - start;
          layout.resize(split.id, index, startSize + (total > 0 ? delta / total : 0), this.minSize());
        },
      },
      horizontal ? 'ew-resize' : 'ns-resize'
    );
  }

  protected onGutterKeydown(event: KeyboardEvent, split: ShipWindowSplit, index: number) {
    const layout = this.layoutRef();
    const pair = split.sizes[index] + split.sizes[index + 1];
    let next: number | null = null;
    if (this.#keys.matches(event, 'window-manager.resize-decrease')) next = split.sizes[index] - RESIZE_STEP * pair;
    else if (this.#keys.matches(event, 'window-manager.resize-increase'))
      next = split.sizes[index] + RESIZE_STEP * pair;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = pair;
    if (next === null) return;
    event.preventDefault();
    layout.resize(split.id, index, next, this.minSize());
  }

  // --- tab drag & drop -------------------------------------------------------------------------

  protected onTabPointerDown(event: PointerEvent, stack: ShipWindowStack, id: string) {
    if (event.button !== 0) return;
    if (this.isFloat(stack) && stack.windows.length === 1) {
      // A floating window's only tab is its title bar.
      event.stopPropagation();
      return this.#moveFloat(event, stack.id);
    }
    if (!this.movable()) return;
    const tab = event.currentTarget as HTMLElement;
    const sx = event.clientX;
    const sy = event.clientY;
    const touch = event.pointerType === 'touch';
    let started = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const begin = (x: number, y: number) => {
      started = true;
      clearTimeout(timer);
      try {
        tab.setPointerCapture(event.pointerId);
      } catch {
        // The pointer may already be gone; the document listeners still track it.
      }
      this.drag.set({ windowId: id, x, y });
      this.#doc.body.style.userSelect = 'none';
      this.#doc.getSelection()?.removeAllRanges();
    };

    if (touch) timer = setTimeout(() => begin(sx, sy), LONG_PRESS_MS);

    this.#session({
      move: (ev) => {
        if (!started) {
          const dist = Math.hypot(ev.clientX - sx, ev.clientY - sy);
          if (touch) {
            // A touch that moves before the long press is a scroll of the tab strip.
            if (dist > LONG_PRESS_SLOP) this.#endSession?.();
            return;
          }
          if (dist < DRAG_THRESHOLD) return;
          begin(ev.clientX, ev.clientY);
        }
        this.drag.set({ windowId: id, x: ev.clientX, y: ev.clientY });
        this.dropTarget.set(this.#findDrop(ev, id, null));
      },
      touchmove: (ev) => {
        if (started) ev.preventDefault();
      },
      end: (commit) => {
        clearTimeout(timer);
        const target = this.dropTarget();
        this.drag.set(null);
        this.dropTarget.set(null);
        this.#doc.body.style.userSelect = '';
        if (!started) return;
        this.#swallowClick();
        if (commit && target) {
          const layout = this.layoutRef();
          if (target.kind === 'float') layout.float(id, target.rect);
          else if (target.kind === 'edge') layout.dockToEdge(id, target.zone);
          else if (target.kind === 'gap') layout.moveToGap(id, target.splitId, target.index);
          else if (target.zone === 'tabs') layout.moveToStack(id, target.stackId, 'center', target.index);
          else layout.moveToStack(id, target.stackId, target.zone);
          this.#focusTab(id);
        }
      },
    });
  }

  /**
   * What is under the pointer while dragging a tab (`windowId`) or a floating region (`floatId`), in order:
   * a gap between regions, a tab strip, the manager's border, then a region's edges or centre. A floating
   * region only docks on the first three; anywhere else it stays floating where it was dropped.
   */
  #findDrop(ev: PointerEvent, windowId: string | null, floatId: string | null): DropTarget | null {
    const host = this.#el.nativeElement;
    const box = host.getBoundingClientRect();
    const layout = this.layoutRef();
    const mode = this.mode();
    const dockable = mode === 'dock' && !layout.maximized();
    const inside =
      ev.clientX >= box.left && ev.clientX <= box.right && ev.clientY >= box.top && ev.clientY <= box.bottom;
    const tear = (): DropTarget | null => {
      if (!dockable || !windowId) return null;
      const w = TEAR_SIZE.w;
      const h = TEAR_SIZE.h;
      const x = (ev.clientX - box.left) / box.width - w / 2;
      const y = (ev.clientY - box.top) / box.height - 0.02;
      return { kind: 'float', rect: clampRect({ x, y, w, h }) };
    };
    if (!inside) return tear();
    if (dockable && !layout.root()) {
      // With nothing docked the whole manager is the target: a tab docks anywhere, but a floating
      // window only docks from the border band, so it can still be moved around.
      const near = Math.min(
        ev.clientX - box.left,
        box.right - ev.clientX,
        ev.clientY - box.top,
        box.bottom - ev.clientY
      );
      return !floatId || near < OUTER_EDGE_PX ? { kind: 'edge', zone: 'center' } : null;
    }

    const el = this.#doc.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
    if (!el || !host.contains(el)) return tear();

    // 1. A gap between two regions: a new region goes there.
    const gutter = el.closest<HTMLElement>('.sh-window-gutter');
    const splitId = gutter?.parentElement?.dataset['split'];
    if (dockable && gutter && splitId) return { kind: 'gap', splitId, index: Number(gutter.dataset['gap']) };

    const stackEl = el.closest<HTMLElement>('.sh-window-stack');
    const stackId = stackEl?.dataset['stack'];
    const stacks = allStacks(layout.state());
    const to = stackId ? stacks.find((st) => st.id === stackId) : undefined;
    const from = windowId ? stacks.find((st) => st.windows.includes(windowId)) : stacks.find((st) => st.id === floatId);
    const own = !!to && !!from && from.id === to.id;

    if (mode === 'grid-move') {
      if (!stackEl || !to || own) return null;
      return { kind: 'stack', stackId: to.id, zone: this.#zoneIn(stackEl, ev, true) };
    }

    // 2. A tab strip: join its tabs at the insert line.
    const strip = el.closest<HTMLElement>('.sh-window-header');
    if (stackEl && to && (strip || mode === 'tabs')) {
      const tabs = [...stackEl.querySelectorAll<HTMLElement>('.sh-window-tab')];
      const sbox = stackEl.getBoundingClientRect();
      let index = tabs.findIndex((t) => {
        const r = t.getBoundingClientRect();
        return ev.clientX < r.left + r.width / 2;
      });
      if (index < 0) index = tabs.length;
      const at = windowId ? to.windows.indexOf(windowId) : -1;
      if (own && (windowId === null || index === at || index === at + 1)) return null;
      const edge =
        index < tabs.length ? tabs[index].getBoundingClientRect().left : tabs.at(-1)?.getBoundingClientRect().right;
      return { kind: 'stack', stackId: to.id, zone: 'tabs', index, x: (edge ?? sbox.left) - sbox.left };
    }

    // 3. The manager's border: dock along that side.
    if (dockable) {
      const edges: [ShipWindowZone, number][] = [
        ['left', ev.clientX - box.left],
        ['right', box.right - ev.clientX],
        ['top', ev.clientY - box.top],
        ['bottom', box.bottom - ev.clientY],
      ];
      const [side, dist] = edges.sort((p, q) => p[1] - q[1])[0];
      if (dist < OUTER_EDGE_PX) return { kind: 'edge', zone: side };
    }

    // A floating region stays floating anywhere else.
    if (floatId) return null;
    if (!stackEl || !to || !from) return tear();

    // 4. A floating region's body: join its tabs (its own body tears the tab off).
    if (this.isFloat(to)) return own ? tear() : { kind: 'stack', stackId: to.id, zone: 'center' };

    // 5. A docked region: its edges split it, its centre groups. Its own centre tears the tab off.
    const zone = this.#zoneIn(stackEl, ev, false);
    if (own && (zone === 'center' || to.windows.length === 1)) return tear();
    return { kind: 'stack', stackId: to.id, zone };
  }

  protected isGapTarget(splitId: string, index: number) {
    const t = this.dropTarget();
    return t?.kind === 'gap' && t.splitId === splitId && t.index === index;
  }

  /** Which part of a region the pointer is over: one of its edges (outer quarter) or the centre. */
  #zoneIn(stackEl: HTMLElement, ev: PointerEvent, swapCentre: boolean): ShipWindowZone {
    const r = stackEl.getBoundingClientRect();
    const px = (ev.clientX - r.left) / r.width;
    const py = (ev.clientY - r.top) / r.height;
    const nearest = Math.min(px, 1 - px, py, 1 - py);
    // In grid-move the centre (swap) gets the bigger share; edges re-tile.
    if (nearest >= (swapCentre ? DOCK_EDGE * 0.8 : DOCK_EDGE)) return 'center';
    return nearest === px ? 'left' : nearest === 1 - px ? 'right' : nearest === py ? 'top' : 'bottom';
  }

  // --- floating regions ------------------------------------------------------------------------

  protected onFloatPointerDown(stackId: string) {
    this.layoutRef().raise(stackId);
  }

  /** Pointer down on a floating region's header (outside its tabs) moves the region. */
  protected onHeaderPointerDown(event: PointerEvent, stack: ShipWindowStack) {
    if (event.button !== 0 || !this.isFloat(stack)) return;
    const target = event.target as HTMLElement;
    if (target.closest('.sh-window-tab, .sh-window-action')) return;
    this.#moveFloat(event, stack.id);
  }

  #moveFloat(event: PointerEvent, stackId: string) {
    const layout = this.layoutRef();
    const float = layout.floating().find((f) => f.stack.id === stackId);
    if (!float) return;
    event.preventDefault();
    layout.raise(stackId);
    const header = event.currentTarget as HTMLElement;
    try {
      header.setPointerCapture(event.pointerId);
    } catch {
      // Tracked through the document listeners anyway.
    }
    const box = this.#el.nativeElement.getBoundingClientRect();
    const sx = event.clientX;
    const sy = event.clientY;
    let started = false;

    this.#session(
      {
        move: (ev) => {
          if (!started && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
          if (!started) {
            started = true;
            this.movingFloat.set(stackId);
            this.#doc.body.style.userSelect = 'none';
          }
          layout.moveFloat(stackId, {
            x: float.x + (ev.clientX - sx) / box.width,
            y: float.y + (ev.clientY - sy) / box.height,
          });
          const target = this.#findDrop(ev, null, stackId);
          this.dropTarget.set(target?.kind === 'float' ? null : target);
        },
        end: (commit) => {
          const target = this.dropTarget();
          this.movingFloat.set(null);
          this.dropTarget.set(null);
          this.#doc.body.style.userSelect = '';
          if (!started) return;
          this.#swallowClick();
          if (!commit) return layout.moveFloat(stackId, { x: float.x, y: float.y });
          if (!target) return;
          if (target.kind === 'edge') layout.moveStack(stackId, null, target.zone);
          else if (target.kind === 'gap') layout.moveStackToGap(stackId, target.splitId, target.index);
          else if (target.kind === 'stack') {
            if (target.zone === 'tabs') layout.moveStack(stackId, target.stackId, 'center', target.index);
            else layout.moveStack(stackId, target.stackId, target.zone);
          }
        },
      },
      'grabbing'
    );
  }

  protected onFloatResize(event: PointerEvent, float: ShipWindowFloat, dir: ResizeDir) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const layout = this.layoutRef();
    layout.raise(float.stack.id);
    const box = this.#el.nativeElement.getBoundingClientRect();
    const sx = event.clientX;
    const sy = event.clientY;
    const start = { x: float.x, y: float.y, w: float.w, h: float.h };
    const cursor = getComputedStyle(event.currentTarget as HTMLElement).cursor;

    this.#session(
      {
        move: (ev) => {
          const dx = (ev.clientX - sx) / box.width;
          const dy = (ev.clientY - sy) / box.height;
          let { x, y, w, h } = start;
          // Edges past the manager or below the minimum stop instead of pushing the opposite edge.
          if (dir.includes('e')) w = Math.min(start.w + dx, 1 - start.x);
          if (dir.includes('s')) h = Math.min(start.h + dy, 1 - start.y);
          if (dir.includes('w')) {
            const nx = Math.max(0, Math.min(start.x + dx, start.x + start.w - 0.15));
            w = start.w + (start.x - nx);
            x = nx;
          }
          if (dir.includes('n')) {
            const ny = Math.max(0, Math.min(start.y + dy, start.y + start.h - 0.15));
            h = start.h + (start.y - ny);
            y = ny;
          }
          layout.moveFloat(float.stack.id, { x, y, w, h });
        },
        end: (commit) => {
          if (!commit) layout.moveFloat(float.stack.id, start);
        },
      },
      cursor
    );
  }

  /** The click that ends a drag must not also activate whatever is under the pointer. */
  #swallowClick() {
    const stop = (e: Event) => {
      e.stopPropagation();
      e.preventDefault();
    };
    this.#doc.addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => this.#doc.removeEventListener('click', stop, { capture: true }), 0);
  }

  // --- pointer session -------------------------------------------------------------------------

  #endSession: (() => void) | null = null;

  #session(
    handlers: {
      move: (ev: PointerEvent) => void;
      touchmove?: (ev: TouchEvent) => void;
      end?: (commit: boolean) => void;
    },
    cursor?: string
  ) {
    this.#endSession?.();
    const ac = new AbortController();
    const signal = ac.signal;
    const doc = this.#doc;
    const finish = (commit: boolean) => {
      if (signal.aborted) return;
      ac.abort();
      this.#endSession = null;
      if (cursor) doc.documentElement.style.cursor = '';
      handlers.end?.(commit);
    };
    this.#endSession = () => finish(false);
    if (cursor) doc.documentElement.style.cursor = cursor;
    doc.addEventListener('pointermove', handlers.move, { signal });
    doc.addEventListener('pointerup', () => finish(true), { signal });
    doc.addEventListener('pointercancel', () => finish(false), { signal });
    doc.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          finish(false);
        }
      },
      { signal, capture: true }
    );
    if (handlers.touchmove) doc.addEventListener('touchmove', handlers.touchmove, { signal, passive: false });
    // Dragging across text must not select it.
    doc.addEventListener('selectstart', (e) => e.preventDefault(), { signal });
  }
}
