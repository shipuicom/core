import { computed, signal } from '@angular/core';
import { generateUniqueId } from '@ship-ui/core';
import { firstValueFrom, isObservable, Observable } from 'rxjs';

/**
 * How a `sh-window-manager` arranges its windows.
 * - `tabs`: one tab strip, one window visible at a time; tabs reorder by dragging.
 * - `grid`: every window in its own tile; tiles resize but never move.
 * - `grid-move`: the same tiles; drag a tab onto another tile to swap them.
 * - `dock`: free docking; drop a tab on a region's edge to split it, on its centre or tab strip to group it.
 */
export type ShipWindowMode = 'tabs' | 'grid' | 'grid-move' | 'dock';

/** Where a window lands relative to a target region. `center` groups it as a tab, an edge splits the region. */
export type ShipWindowZone = 'center' | 'left' | 'right' | 'top' | 'bottom';

/** A region holding one or more windows as tabs. */
export interface ShipWindowStack {
  type: 'stack';
  id: string;
  /** Window ids in tab order. */
  windows: string[];
  /** The visible window. */
  active: string;
}

/** A row (side by side) or column (stacked) of regions. */
export interface ShipWindowSplit {
  type: 'row' | 'col';
  id: string;
  children: ShipWindowTree[];
  /** Share of each child, summing to 1. */
  sizes: number[];
}

export type ShipWindowTree = ShipWindowStack | ShipWindowSplit;

/** A box in fractions (0–1) of the manager, so it scales with it. */
export interface ShipWindowRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** An undocked region floating above the docked layout. */
export interface ShipWindowFloat extends ShipWindowRect {
  stack: ShipWindowStack;
  /** Paint order; the highest is in front. */
  z: number;
}

/** The whole layout. Plain JSON: save it anywhere and pass it back as `initial`. */
export interface ShipWindowLayoutState {
  root: ShipWindowTree | null;
  /** Undocked windows (only in `dock` mode). */
  floating: ShipWindowFloat[];
  /** Windows the user closed; they stay closed until `open()` is called. */
  closed: string[];
  /** The window that last received focus; `open()` places new windows beside it. */
  focused: string | null;
  /** The window shown full size, if any. */
  maximized: string | null;
}

/** Target for `open()` and `move()`: next to another window, or into it as a tab. */
export interface ShipWindowTarget {
  /** A window whose region is the target. Leave it out to dock against the manager's own edge. */
  to?: string;
  /** Edge to split on, or `center` (default) to join its tabs. Floating regions only take `center`. */
  zone?: ShipWindowZone;
  /** Tab position when joining a region; defaults to the end. */
  index?: number;
}

export interface ShipWindowLayoutOptions {
  /** A saved layout (from `toJSON()`) to start from. Windows it names that are not declared are dropped. */
  initial?: Partial<ShipWindowLayoutState> | null;
  /** Persist the layout to `localStorage` under this key and restore it on load. */
  storageKey?: string;
  /** Called before a window closes; return `false` (or a Promise / Observable of it) to keep it open. */
  onBeforeClose?: (windowId: string) => boolean | Promise<boolean> | Observable<boolean>;
}

const EMPTY: ShipWindowLayoutState = { root: null, floating: [], closed: [], focused: null, maximized: null };

// --- pure tree helpers -----------------------------------------------------------------------

const nid = () => 'wm-' + generateUniqueId();
const even = (n: number) => Array.from({ length: n }, () => 1 / n);

/** Every window id in the tree, in reading order. */
export function stackOf(windows: string[], active = windows[0] ?? ''): ShipWindowStack {
  return { type: 'stack', id: nid(), windows, active };
}

export function windowsOf(node: ShipWindowTree | null): string[] {
  if (!node) return [];
  return node.type === 'stack' ? [...node.windows] : node.children.flatMap(windowsOf);
}

/** Every stack in the tree, in reading order. */
export function stacksOf(node: ShipWindowTree | null): ShipWindowStack[] {
  if (!node) return [];
  return node.type === 'stack' ? [node] : node.children.flatMap(stacksOf);
}

export function findStack(node: ShipWindowTree | null, windowId: string): ShipWindowStack | null {
  return stacksOf(node).find((s) => s.windows.includes(windowId)) ?? null;
}

/** A balanced grid of single-window tiles: columns = ceil(sqrt(n)). */
export function buildGrid(ids: string[]): ShipWindowTree | null {
  if (!ids.length) return null;
  if (ids.length === 1) return stackOf(ids);
  const cols = Math.ceil(Math.sqrt(ids.length));
  const rows: ShipWindowTree[] = [];
  for (let r = 0; r < ids.length; r += cols) {
    const cells = ids.slice(r, r + cols).map((id) => stackOf([id]));
    rows.push(cells.length === 1 ? cells[0] : { type: 'row', id: nid(), children: cells, sizes: even(cells.length) });
  }
  return rows.length === 1 ? rows[0] : { type: 'col', id: nid(), children: rows, sizes: even(rows.length) };
}

export function buildLayout(mode: ShipWindowMode, ids: string[]): ShipWindowTree | null {
  if (!ids.length) return null;
  return mode === 'tabs' ? stackOf(ids) : buildGrid(ids);
}

/** Whether a tree satisfies a mode's shape: one stack for `tabs`, one window per tile for the grids. */
export function fitsMode(mode: ShipWindowMode, root: ShipWindowTree | null): boolean {
  if (!root || mode === 'dock') return true;
  if (mode === 'tabs') return root.type === 'stack';
  return stacksOf(root).every((s) => s.windows.length === 1);
}

function patch(node: ShipWindowTree, id: string, fn: (n: ShipWindowTree) => ShipWindowTree): ShipWindowTree {
  if (node.id === id) return fn(node);
  if (node.type === 'stack') return node;
  return { ...node, children: node.children.map((c) => patch(c, id, fn)) };
}

/** Drop empty stacks, collapse single-child splits and flatten same-direction nesting. */
export function simplify(node: ShipWindowTree | null): ShipWindowTree | null {
  if (!node) return null;
  if (node.type === 'stack') return node.windows.length ? node : null;
  const children: ShipWindowTree[] = [];
  const sizes: number[] = [];
  node.children.forEach((child, i) => {
    const s = simplify(child);
    if (!s) return;
    const share = node.sizes[i] ?? 1 / node.children.length;
    if (s.type === node.type) {
      s.children.forEach((gc, gi) => {
        children.push(gc);
        sizes.push(share * s.sizes[gi]);
      });
    } else {
      children.push(s);
      sizes.push(share);
    }
  });
  if (!children.length) return null;
  if (children.length === 1) return children[0];
  const total = sizes.reduce((a, b) => a + b, 0) || 1;
  return { ...node, children, sizes: sizes.map((s) => s / total) };
}

export function removeWindow(root: ShipWindowTree | null, windowId: string): ShipWindowTree | null {
  if (!root) return null;
  const strip = (node: ShipWindowTree): ShipWindowTree => {
    if (node.type === 'stack') {
      const at = node.windows.indexOf(windowId);
      if (at < 0) return node;
      const windows = node.windows.filter((w) => w !== windowId);
      // Closing the visible tab shows its neighbour, the way a browser does.
      const active = node.active === windowId ? (windows[Math.min(at, windows.length - 1)] ?? '') : node.active;
      return { ...node, windows, active };
    }
    return { ...node, children: node.children.map(strip) };
  };
  return simplify(strip(root));
}

/** Put a region's windows into (or beside) the stack `stackId` in the tree. */
export function insertStack(
  root: ShipWindowTree | null,
  unit: ShipWindowStack,
  stackId: string | null,
  zone: ShipWindowZone = 'center',
  index?: number
): ShipWindowTree {
  if (!root) return { ...unit };
  const target = stackId ?? stacksOf(root)[0].id;
  const next = patch(root, target, (n) => {
    if (n.type !== 'stack') return n;
    if (zone === 'center') return joinStack(n, unit, index);
    const before = zone === 'left' || zone === 'top';
    const type = zone === 'left' || zone === 'right' ? 'row' : 'col';
    return { type, id: nid(), children: before ? [unit, n] : [n, unit], sizes: even(2) };
  });
  return simplify(next) ?? next;
}

/** Add a region's windows to a stack's tabs at `index` (default: the end), showing the moved active one. */
export function joinStack(target: ShipWindowStack, unit: ShipWindowStack, index?: number): ShipWindowStack {
  const windows = target.windows.filter((w) => !unit.windows.includes(w));
  windows.splice(Math.min(index ?? windows.length, windows.length), 0, ...unit.windows);
  return { ...target, windows, active: unit.active };
}

export function insertWindow(
  root: ShipWindowTree | null,
  windowId: string,
  stackId: string | null,
  zone: ShipWindowZone = 'center',
  index?: number
): ShipWindowTree {
  return insertStack(root, stackOf([windowId]), stackId, zone, index);
}

/** Insert a region into a split as a new child after child `index` (the gap between `index` and `index + 1`). */
export function insertInSplit(
  root: ShipWindowTree,
  unit: ShipWindowStack,
  splitId: string,
  index: number
): ShipWindowTree {
  return patch(root, splitId, (n) => {
    if (n.type === 'stack') return n;
    const share = 1 / (n.children.length + 1);
    const sizes = n.sizes.map((x) => x * (1 - share));
    sizes.splice(index + 1, 0, share);
    const children = [...n.children];
    children.splice(index + 1, 0, unit);
    return { ...n, children, sizes };
  });
}

/** Dock a region against an outer edge of the whole tree. */
export function insertAtEdge(root: ShipWindowTree | null, unit: ShipWindowStack, zone: ShipWindowZone): ShipWindowTree {
  if (!root || zone === 'center') return root ? insertStack(root, unit, null, 'center') : { ...unit };
  const before = zone === 'left' || zone === 'top';
  const type = zone === 'left' || zone === 'right' ? 'row' : 'col';
  const share = 0.3;
  const split: ShipWindowSplit = {
    type,
    id: nid(),
    children: before ? [unit, root] : [root, unit],
    sizes: before ? [share, 1 - share] : [1 - share, share],
  };
  return simplify(split) ?? split;
}

/** Validate untrusted (stored) JSON into a tree, giving every node an id. */
export function normalize(node: unknown): ShipWindowTree | null {
  if (!node || typeof node !== 'object') return null;
  const n = node as Record<string, unknown>;
  const id = typeof n['id'] === 'string' && n['id'] ? n['id'] : nid();
  if (n['type'] === 'stack') {
    const windows = Array.isArray(n['windows'])
      ? [...new Set(n['windows'].filter((w): w is string => typeof w === 'string'))]
      : [];
    if (!windows.length) return null;
    const active = typeof n['active'] === 'string' && windows.includes(n['active']) ? n['active'] : windows[0];
    return { type: 'stack', id, windows, active };
  }
  if ((n['type'] === 'row' || n['type'] === 'col') && Array.isArray(n['children'])) {
    const raw = Array.isArray(n['sizes']) ? n['sizes'] : [];
    const children: ShipWindowTree[] = [];
    const sizes: number[] = [];
    n['children'].forEach((c, i) => {
      const child = normalize(c);
      if (!child) return;
      children.push(child);
      const s = raw[i];
      sizes.push(typeof s === 'number' && s > 0 && Number.isFinite(s) ? s : 1);
    });
    return simplify({ type: n['type'], id, children, sizes });
  }
  return null;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const MIN_FLOAT = 0.15;

/** Keep a floating box at least `MIN_FLOAT` big and inside the manager. */
export function clampRect(r: ShipWindowRect): ShipWindowRect {
  const w = clamp(r.w, MIN_FLOAT, 1);
  const h = clamp(r.h, MIN_FLOAT, 1);
  return { x: clamp(r.x, 0, 1 - w), y: clamp(r.y, 0, 1 - h), w, h };
}

function normalizeFloats(raw: unknown): ShipWindowFloat[] {
  if (!Array.isArray(raw)) return [];
  const out: ShipWindowFloat[] = [];
  raw.forEach((f, i) => {
    if (!f || typeof f !== 'object') return;
    const r = f as Record<string, unknown>;
    const stack = normalize(r['stack']);
    if (!stack || stack.type !== 'stack') return;
    const num = (k: string, d: number) => (typeof r[k] === 'number' && Number.isFinite(r[k]) ? (r[k] as number) : d);
    out.push({
      stack,
      ...clampRect({ x: num('x', 0.3), y: num('y', 0.25), w: num('w', 0.4), h: num('h', 0.5) }),
      z: num('z', i + 1),
    });
  });
  return out;
}

/** Keep each window in one place only (the first one in reading order, docked before floating). */
export function dedupeWindows(
  root: ShipWindowTree | null,
  floating: ShipWindowFloat[]
): { root: ShipWindowTree | null; floating: ShipWindowFloat[] } {
  const seen = new Set<string>();
  const keep = (st: ShipWindowStack): ShipWindowStack => {
    const windows = st.windows.filter((w) => !seen.has(w));
    windows.forEach((w) => seen.add(w));
    return { ...st, windows, active: windows.includes(st.active) ? st.active : (windows[0] ?? '') };
  };
  const walk = (node: ShipWindowTree): ShipWindowTree =>
    node.type === 'stack' ? keep(node) : { ...node, children: node.children.map(walk) };
  const tree = root ? simplify(walk(root)) : null;
  return {
    root: tree,
    floating: floating.map((f) => ({ ...f, stack: keep(f.stack) })).filter((f) => f.stack.windows.length > 0),
  };
}

/** Every stack in a state: the docked tree first, then floating regions. */
export function allStacks(s: ShipWindowLayoutState): ShipWindowStack[] {
  return [...stacksOf(s.root), ...s.floating.map((f) => f.stack)];
}

/** Every open window in a state, docked first. */
export function allWindows(s: ShipWindowLayoutState): string[] {
  return allStacks(s).flatMap((st) => st.windows);
}

// --- the layout controller -------------------------------------------------------------------

/** Where `open()` and `dock()` put a window when no target is given and nothing is focused. */
const DEFAULT_FLOAT: ShipWindowRect = { x: 0.3, y: 0.2, w: 0.4, h: 0.5 };

/**
 * The state of a window manager, as signals, plus the commands that change it. Create one with
 * `createWindowLayout()` and pass it to `<sh-window-manager [layout]>` to drive the layout from code
 * (`open`, `close`, `move`, `float`, `dock`, `maximize`) or to save and restore it. Without one, the
 * manager keeps its own.
 */
export class ShipWindowLayout {
  #options: ShipWindowLayoutOptions;
  #state = signal<ShipWindowLayoutState>(EMPTY);
  #mode: ShipWindowMode | null = null;
  #declared: string[] = [];
  #restored = false;
  /** Where each floating window was undocked from, so docking it again puts it back. */
  #origin = new Map<string, string>();

  /** The whole layout as one plain object. */
  readonly state = this.#state.asReadonly();
  readonly root = computed(() => this.#state().root);
  readonly floating = computed(() => this.#state().floating);
  readonly focused = computed(() => this.#state().focused);
  readonly maximized = computed(() => this.#state().maximized);
  readonly closed = computed(() => this.#state().closed);
  /** Open window ids, docked ones in reading order first, then floating ones. */
  readonly openWindows = computed(() => allWindows(this.#state()));

  constructor(options: ShipWindowLayoutOptions = {}) {
    this.#options = options;
    const saved = options.initial ?? this.#load();
    if (saved) {
      this.#restored = true;
      const { root, floating } = dedupeWindows(normalize(saved.root), normalizeFloats(saved.floating));
      this.#state.set({
        root,
        floating,
        closed: Array.isArray(saved.closed) ? saved.closed.filter((c) => typeof c === 'string') : [],
        focused: typeof saved.focused === 'string' ? saved.focused : null,
        maximized: typeof saved.maximized === 'string' ? saved.maximized : null,
      });
    }
  }

  /** The mode the manager last reported. */
  get mode(): ShipWindowMode {
    return this.#mode ?? 'dock';
  }

  isOpen(windowId: string): boolean {
    return this.openWindows().includes(windowId);
  }

  isFloating(windowId: string): boolean {
    return this.floating().some((f) => f.stack.windows.includes(windowId));
  }

  /** The stack (tab region, docked or floating) a window is in. */
  stackOf(windowId: string): ShipWindowStack | null {
    return allStacks(this.#state()).find((s) => s.windows.includes(windowId)) ?? null;
  }

  /** Show a window: make it its region's visible tab, the focused window, and bring a floating one to the front. */
  focus(windowId: string) {
    const stack = this.stackOf(windowId);
    if (!stack) return this.open(windowId);
    this.#update((s) => {
      let next = this.#patchStack(s, stack.id, (n) => (n.active === windowId ? n : { ...n, active: windowId }));
      next = this.#raise(next, stack.id);
      // Switching tabs inside the maximized region keeps it maximized, showing the new tab.
      const maximized = s.maximized && stack.windows.includes(s.maximized) ? windowId : null;
      return { ...next, focused: windowId, maximized };
    });
  }

  /**
   * Open a window (it must be declared with `<sh-window>`). In `dock` it joins the focused window's tabs,
   * or the `target` you give (`{ zone }` alone docks it against the manager's edge); in the grids it gets
   * its own tile; in `tabs` a new tab. An open window is moved to `target`, or focused.
   */
  open(windowId: string, target?: ShipWindowTarget) {
    if (this.isOpen(windowId)) {
      if (target) this.move(windowId, target);
      else this.focus(windowId);
      return;
    }
    const mode = this.mode;
    this.#update((s) => {
      const unit = stackOf([windowId]);
      let next: ShipWindowLayoutState = { ...s, closed: s.closed.filter((c) => c !== windowId) };
      if (mode === 'grid' || mode === 'grid-move') {
        next.root = buildGrid([...windowsOf(s.root), windowId]);
      } else if (mode === 'tabs') {
        next.root = insertStack(s.root, unit, null, 'center');
      } else if (target && !target.to) {
        next.root = insertAtEdge(s.root, unit, target.zone ?? 'right');
      } else {
        const anchor = target?.to ?? s.focused;
        const stack = anchor ? allStacks(s).find((st) => st.windows.includes(anchor)) : null;
        next = this.#attach(next, unit, stack?.id ?? null, target?.zone ?? 'center', target?.index);
      }
      return { ...next, focused: windowId, maximized: null };
    });
  }

  /** Close a window, asking `onBeforeClose` first. Resolves `true` when it closed. */
  async close(windowId: string): Promise<boolean> {
    if (!this.isOpen(windowId)) return false;
    const veto = this.#options.onBeforeClose;
    if (veto) {
      const result = veto(windowId);
      const ok = isObservable(result) ? await firstValueFrom(result) : await result;
      if (!ok || !this.isOpen(windowId)) return false;
    }
    this.#origin.delete(windowId);
    this.#update((s) => {
      const stack = allStacks(s).find((st) => st.windows.includes(windowId));
      const next = this.#detach(s, windowId);
      const sibling = stack?.windows.find((w) => w !== windowId);
      const neighbour = sibling ? allStacks(next).find((st) => st.windows.includes(sibling))?.active : null;
      return {
        ...next,
        closed: [...s.closed.filter((c) => c !== windowId), windowId],
        focused: s.focused === windowId ? (neighbour ?? allWindows(next)[0] ?? null) : s.focused,
        maximized: s.maximized === windowId ? null : s.maximized,
      };
    });
    return true;
  }

  /** Open a closed window, close an open one. */
  toggle(windowId: string) {
    if (this.isOpen(windowId)) void this.close(windowId);
    else this.open(windowId);
  }

  /**
   * Move an open window next to (or into) another window's region, or against the manager's edge when
   * `to` is left out. In `grid-move` a centre drop swaps the two tiles and an edge drop re-tiles; in
   * `tabs` it reorders; in `grid` nothing moves.
   */
  move(windowId: string, target: ShipWindowTarget) {
    if (!this.isOpen(windowId)) return;
    if (!target.to) return this.dockToEdge(windowId, target.zone ?? 'right');
    const to = this.stackOf(target.to);
    if (to) this.moveToStack(windowId, to.id, target.zone ?? 'center', target.index);
  }

  /** `move()` addressed by stack id, as the drag and keyboard interactions report it. */
  moveToStack(windowId: string, stackId: string, zone: ShipWindowZone = 'center', index?: number) {
    const mode = this.mode;
    if (mode === 'grid') return;
    const s = this.#state();
    const from = allStacks(s).find((st) => st.windows.includes(windowId));
    const to = allStacks(s).find((st) => st.id === stackId);
    if (!from || !to) return;
    const toFloat = s.floating.some((f) => f.stack.id === to.id);

    if (mode === 'grid-move') {
      if (from.id === to.id) return;
      if (zone === 'center') return this.swap(windowId, to.windows[0]);
      this.#update((st) => ({
        ...this.#attach(this.#detach(st, windowId), stackOf([windowId]), to.id, zone),
        focused: windowId,
      }));
      return;
    }
    if (mode === 'tabs' || toFloat) zone = 'center';

    if (zone === 'center' && from.id === to.id) {
      // Reorder within the strip; `index` counts the strip as it is before the move.
      const at = from.windows.indexOf(windowId);
      let dest = Math.min(index ?? from.windows.length, from.windows.length);
      if (dest > at) dest--;
      if (dest === at) return this.focus(windowId);
      const windows = from.windows.filter((w) => w !== windowId);
      windows.splice(dest, 0, windowId);
      this.#update((st) => ({
        ...this.#patchStack(st, from.id, (n) => ({ ...n, windows, active: windowId })),
        focused: windowId,
      }));
      return;
    }
    // Splitting a region by its own only window would just recreate it.
    if (from.id === to.id && from.windows.length === 1) return;

    this.#origin.delete(windowId);
    this.#update((st) => {
      const next = this.#attach(this.#detach(st, windowId), stackOf([windowId]), to.id, zone, index);
      return { ...this.#raise(next, to.id), focused: windowId, maximized: null };
    });
  }

  /** Dock a window against one of the manager's outer edges, spanning its full height or width. */
  dockToEdge(windowId: string, zone: ShipWindowZone) {
    if (this.mode !== 'dock' || !this.isOpen(windowId)) return;
    this.#origin.delete(windowId);
    this.#update((s) => {
      const next = this.#detach(s, windowId);
      return { ...next, root: insertAtEdge(next.root, stackOf([windowId]), zone), focused: windowId, maximized: null };
    });
  }

  /**
   * Undock a window into a floating region (`dock` mode only), at `rect` in fractions of the manager.
   * Opens it floating when closed. A window already floating alone is just moved.
   */
  float(windowId: string, rect?: Partial<ShipWindowRect>) {
    if (this.mode !== 'dock') return;
    const s = this.#state();
    const current = s.floating.find((f) => f.stack.windows.includes(windowId));
    if (current && current.stack.windows.length === 1) {
      if (rect) this.moveFloat(current.stack.id, rect);
      return this.focus(windowId);
    }
    const docked = findStack(s.root, windowId);
    if (docked) this.#origin.set(windowId, docked.id);
    const offset = (s.floating.length % 6) * 0.04;
    const box = clampRect({ ...DEFAULT_FLOAT, x: DEFAULT_FLOAT.x + offset, y: DEFAULT_FLOAT.y + offset, ...rect });
    this.#update((st) => {
      const next = this.isOpen(windowId) ? this.#detach(st, windowId) : st;
      const float: ShipWindowFloat = { stack: stackOf([windowId]), ...box, z: this.#topZ(next) + 1 };
      return {
        ...next,
        floating: [...next.floating, float],
        closed: next.closed.filter((c) => c !== windowId),
        focused: windowId,
        maximized: null,
      };
    });
  }

  /**
   * Dock a floating window: back where it was undocked from when that region still exists, otherwise
   * into `target` or against the right edge.
   */
  dock(windowId: string, target?: ShipWindowTarget) {
    if (target) return this.move(windowId, target);
    const origin = this.#origin.get(windowId);
    const back = origin && stacksOf(this.root()).find((st) => st.id === origin);
    if (back) this.moveToStack(windowId, back.id, 'center');
    else if (!this.root()) this.dockToEdge(windowId, 'center');
    else this.dockToEdge(windowId, 'right');
  }

  /** Float a docked window, dock a floating one. */
  toggleFloat(windowId: string) {
    if (this.isFloating(windowId)) this.dock(windowId);
    else this.float(windowId);
  }

  /** Dock a whole region (with all its tabs) into another region, or against the manager's edge when `stackId` is null. */
  moveStack(fromStackId: string, stackId: string | null, zone: ShipWindowZone = 'center', index?: number) {
    if (this.mode !== 'dock' || fromStackId === stackId) return;
    const s = this.#state();
    const from = allStacks(s).find((st) => st.id === fromStackId);
    if (!from) return;
    const unit = stackOf([...from.windows], from.active);
    from.windows.forEach((w) => this.#origin.delete(w));
    this.#update((st) => {
      let next = st;
      for (const w of from.windows) next = this.#detach(next, w);
      next = stackId
        ? this.#attach(next, unit, stackId, zone, index)
        : { ...next, root: insertAtEdge(next.root, unit, zone) };
      return { ...(stackId ? this.#raise(next, stackId) : next), focused: from.active, maximized: null };
    });
  }

  /**
   * Dock a window into the gap between two regions of a split (`dock` mode): it becomes a new region
   * after child `index` of split `splitId`.
   */
  moveToGap(windowId: string, splitId: string, index: number) {
    const from = this.stackOf(windowId);
    if (!from) return;
    this.#toGap(stackOf([windowId]), from.id, [windowId], splitId, index);
  }

  /** Dock a whole region (a floating one, say) into the gap after child `index` of split `splitId`. */
  moveStackToGap(stackId: string, splitId: string, index: number) {
    const from = allStacks(this.#state()).find((st) => st.id === stackId);
    if (!from) return;
    this.#toGap(stackOf([...from.windows], from.active), from.id, from.windows, splitId, index);
  }

  #toGap(unit: ShipWindowStack, fromId: string, windows: string[], splitId: string, index: number) {
    const s = this.#state();
    if (this.mode !== 'dock' || !s.root) return;
    windows.forEach((w) => this.#origin.delete(w));
    this.#update((st) => {
      // Insert first, while the split still has the shape the gap was measured on, then empty the source.
      let next: ShipWindowLayoutState = { ...st, root: insertInSplit(st.root!, unit, splitId, index) };
      next = this.#patchStack(next, fromId, (src) => {
        const rest = src.windows.filter((w) => !windows.includes(w));
        return { ...src, windows: rest, active: rest.includes(src.active) ? src.active : (rest[0] ?? '') };
      });
      return {
        ...next,
        root: simplify(next.root),
        floating: next.floating.filter((f) => f.stack.windows.length > 0),
        focused: unit.active,
        maximized: null,
      };
    });
  }

  /** Move or resize a floating region; the box is kept inside the manager. */
  moveFloat(stackId: string, rect: Partial<ShipWindowRect>) {
    this.#update((s) => ({
      ...s,
      floating: s.floating.map((f) => (f.stack.id === stackId ? { ...f, ...clampRect({ ...f, ...rect }) } : f)),
    }));
  }

  /** Bring a floating region to the front. */
  raise(stackId: string) {
    this.#update((s) => this.#raise(s, stackId));
  }

  /** Swap two open windows' places. */
  swap(a: string, b: string) {
    if (a === b || !this.isOpen(a) || !this.isOpen(b)) return;
    const swapIn = (st: ShipWindowStack): ShipWindowStack =>
      st.windows.includes(a) || st.windows.includes(b)
        ? {
            ...st,
            windows: st.windows.map((w) => (w === a ? b : w === b ? a : w)),
            active: st.active === a ? b : st.active === b ? a : st.active,
          }
        : st;
    this.#update((s) => {
      let next = s;
      for (const st of allStacks(s)) next = this.#patchStack(next, st.id, swapIn);
      return { ...next, focused: a };
    });
  }

  /** Show a window full size (`null` restores the layout). */
  maximize(windowId: string | null) {
    if (windowId && !this.isOpen(windowId)) return;
    if (windowId) this.focus(windowId);
    this.#update((s) => ({ ...s, maximized: windowId }));
  }

  toggleMaximize(windowId: string) {
    this.maximize(this.maximized() === windowId ? null : windowId);
  }

  /** Set the share of child `index` in a split, taking the difference from its next sibling. */
  resize(splitId: string, index: number, fraction: number, min = 0.1) {
    this.#update((s) => {
      if (!s.root) return s;
      return {
        ...s,
        root: patch(s.root, splitId, (n) => {
          if (n.type === 'stack' || index + 1 >= n.sizes.length) return n;
          const pair = n.sizes[index] + n.sizes[index + 1];
          const lo = Math.min(min * pair, pair / 2);
          const a = clamp(fraction, lo, pair - lo);
          const sizes = [...n.sizes];
          sizes[index] = a;
          sizes[index + 1] = pair - a;
          return { ...n, sizes };
        }),
      };
    });
  }

  /** Back to the mode's default arrangement with every declared window open and docked. */
  reset() {
    this.#origin.clear();
    this.#set({
      root: buildLayout(this.mode, this.#declared),
      floating: [],
      closed: [],
      focused: this.#declared[0] ?? null,
      maximized: null,
    });
  }

  /** The layout as plain JSON, ready for `localStorage` or a server, and for `initial` later. */
  toJSON(): ShipWindowLayoutState {
    return structuredClone(this.#state());
  }

  /**
   * Called by `sh-window-manager` whenever its declared windows or mode change. Drops windows that are
   * no longer declared, opens newly declared ones and rebuilds the tree when the mode cannot hold it.
   * @internal
   */
  sync(declared: string[], mode: ShipWindowMode) {
    const prevMode = this.#mode;
    this.#mode = mode;
    this.#declared = declared;
    const s = this.#state();
    const known = new Set(declared);
    const closed = s.closed.filter((c) => known.has(c));
    const closedSet = new Set(closed);

    let next: ShipWindowLayoutState = { ...s, closed };
    for (const id of allWindows(s)) if (!known.has(id)) next = this.#detach(next, id);
    let root = next.root;
    let floating = next.floating;
    const kept = allWindows(next);
    const added = declared.filter((id) => !kept.includes(id) && !closedSet.has(id));

    const first = prevMode === null && !this.#restored;
    const modeChanged = prevMode !== null && prevMode !== mode;
    const floatsLost = mode !== 'dock' && floating.length > 0;
    if (first || modeChanged || floatsLost || !fitsMode(mode, root)) {
      root = buildLayout(mode, first ? added : [...kept, ...added]);
      floating = [];
      this.#origin.clear();
    } else {
      for (const id of added) {
        if (mode === 'grid' || mode === 'grid-move') root = buildGrid([...windowsOf(root), id]);
        else root = insertWindow(root, id, (s.focused && findStack(root, s.focused)?.id) || null);
      }
    }

    const open = allWindows({ ...next, root, floating });
    const result: ShipWindowLayoutState = {
      root,
      floating,
      closed,
      focused: s.focused && open.includes(s.focused) ? s.focused : (open[0] ?? null),
      maximized: s.maximized && open.includes(s.maximized) ? s.maximized : null,
    };
    if (JSON.stringify(result) !== JSON.stringify(s)) this.#set(result);
  }

  // --- internals -------------------------------------------------------------------------------

  /** Take a window out of wherever it is; empty regions disappear. */
  #detach(s: ShipWindowLayoutState, windowId: string): ShipWindowLayoutState {
    if (!s.floating.some((f) => f.stack.windows.includes(windowId))) {
      return { ...s, root: removeWindow(s.root, windowId) };
    }
    const floating = s.floating
      .map((f) => {
        const at = f.stack.windows.indexOf(windowId);
        if (at < 0) return f;
        const windows = f.stack.windows.filter((w) => w !== windowId);
        const active = f.stack.active === windowId ? (windows[Math.min(at, windows.length - 1)] ?? '') : f.stack.active;
        return { ...f, stack: { ...f.stack, windows, active } };
      })
      .filter((f) => f.stack.windows.length > 0);
    return { ...s, floating };
  }

  /** Put a region's windows into (or beside) the stack `stackId`; a floating target only takes tabs. */
  #attach(
    s: ShipWindowLayoutState,
    unit: ShipWindowStack,
    stackId: string | null,
    zone: ShipWindowZone,
    index?: number
  ): ShipWindowLayoutState {
    if (stackId && s.floating.some((f) => f.stack.id === stackId)) {
      return this.#patchStack(s, stackId, (st) => joinStack(st, unit, index));
    }
    const docked = stackId && stacksOf(s.root).some((st) => st.id === stackId) ? stackId : null;
    return { ...s, root: insertStack(s.root, unit, docked, docked ? zone : 'center', index) };
  }

  #patchStack(
    s: ShipWindowLayoutState,
    stackId: string,
    fn: (st: ShipWindowStack) => ShipWindowStack
  ): ShipWindowLayoutState {
    if (s.floating.some((f) => f.stack.id === stackId)) {
      return { ...s, floating: s.floating.map((f) => (f.stack.id === stackId ? { ...f, stack: fn(f.stack) } : f)) };
    }
    if (!s.root) return s;
    return { ...s, root: patch(s.root, stackId, (n) => (n.type === 'stack' ? fn(n) : n)) };
  }

  #topZ(s: ShipWindowLayoutState) {
    return s.floating.reduce((m, f) => Math.max(m, f.z), 0);
  }

  #raise(s: ShipWindowLayoutState, stackId: string): ShipWindowLayoutState {
    const f = s.floating.find((x) => x.stack.id === stackId);
    if (!f || f.z === this.#topZ(s)) return s;
    const z = this.#topZ(s) + 1;
    return { ...s, floating: s.floating.map((x) => (x === f ? { ...x, z } : x)) };
  }

  #update(fn: (s: ShipWindowLayoutState) => ShipWindowLayoutState) {
    this.#set(fn(this.#state()));
  }

  #set(next: ShipWindowLayoutState) {
    this.#state.set(next);
    const key = this.#options.storageKey;
    if (!key || typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Storage full or blocked: the layout still works, it just is not remembered.
    }
  }

  #load(): Partial<ShipWindowLayoutState> | null {
    const key = this.#options.storageKey;
    if (!key || typeof localStorage === 'undefined') return null;
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }
}

/**
 * Create the layout controller for a `sh-window-manager`, the way `createSortableManager()` drives
 * a sortable list:
 *
 * ```ts
 * layout = createWindowLayout({ storageKey: 'my-ide' });
 * // <sh-window-manager [layout]="layout"> … </sh-window-manager>
 * openTerminal() { this.layout.open('terminal', { to: 'editor', zone: 'bottom' }); }
 * popOut() { this.layout.float('preview'); }
 * ```
 */
export function createWindowLayout(options?: ShipWindowLayoutOptions): ShipWindowLayout {
  return new ShipWindowLayout(options);
}
