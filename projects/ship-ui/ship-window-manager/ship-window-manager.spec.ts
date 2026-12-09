import { describe, beforeEach, it, expect } from 'vitest';
import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
  allStacks,
  createWindowLayout,
  ShipWindowLayout,
  ShipWindowMode,
  ShipWindowSplit,
  stacksOf,
  windowsOf,
} from './ship-window-layout';
import { ShipWindow, ShipWindowManager } from './ship-window-manager';

const ids = ['a', 'b', 'c', 'd'];

function layoutIn(mode: ShipWindowMode, windows = ids) {
  const layout = createWindowLayout();
  layout.sync(windows, mode);
  return layout;
}

describe('ShipWindowLayout', () => {
  describe('initial shape', () => {
    it('tabs puts every window in one stack', () => {
      const l = layoutIn('tabs');
      expect(l.root()?.type).toBe('stack');
      expect(windowsOf(l.root())).toEqual(ids);
    });

    it('grid tiles one window per stack in a balanced grid', () => {
      const l = layoutIn('grid');
      const stacks = stacksOf(l.root());
      expect(stacks.length).toBe(4);
      expect(stacks.every((s) => s.windows.length === 1)).toBe(true);
      expect(l.root()?.type).toBe('col');
    });

    it('focuses the first window', () => {
      expect(layoutIn('dock').focused()).toBe('a');
    });
  });

  describe('dock moves', () => {
    let l: ShipWindowLayout;
    beforeEach(() => (l = layoutIn('dock')));

    it('joins another region as a tab at an index', () => {
      l.move('a', { to: 'b', index: 0 });
      const stack = l.stackOf('b')!;
      expect(stack.windows).toEqual(['a', 'b']);
      expect(stack.active).toBe('a');
      expect(stacksOf(l.root()).length).toBe(3);
    });

    it('splits a region when dropped on its edge', () => {
      l.move('a', { to: 'b' });
      l.move('a', { to: 'b', zone: 'bottom' });
      const root = l.root() as ShipWindowSplit;
      const col = JSON.stringify(root);
      expect(col).toContain('"type":"col"');
      expect(l.stackOf('a')!.windows).toEqual(['a']);
      expect(l.stackOf('b')!.windows).toEqual(['b']);
    });

    it('reorders tabs in the same strip', () => {
      l.move('b', { to: 'a' });
      l.move('c', { to: 'a' });
      expect(l.stackOf('a')!.windows).toEqual(['a', 'b', 'c']);
      l.moveToStack('c', l.stackOf('a')!.id, 'center', 0);
      expect(l.stackOf('a')!.windows).toEqual(['c', 'a', 'b']);
      l.moveToStack('c', l.stackOf('a')!.id, 'center', 3);
      expect(l.stackOf('a')!.windows).toEqual(['a', 'b', 'c']);
    });

    it('docks against the outer edge spanning the whole layout', () => {
      l.dockToEdge('d', 'left');
      const root = l.root() as ShipWindowSplit;
      expect(root.type).toBe('row');
      expect(windowsOf(root.children[0])).toEqual(['d']);
      expect(root.sizes[0]).toBeCloseTo(0.3);
    });

    it('collapses emptied regions', () => {
      l.move('a', { to: 'b' });
      l.move('c', { to: 'd' });
      expect(stacksOf(l.root()).length).toBe(2);
      expect(JSON.stringify(l.root())).not.toContain('"windows":[]');
    });
  });

  describe('floating', () => {
    let l: ShipWindowLayout;
    beforeEach(() => (l = layoutIn('dock')));

    it('undocks a window into a floating region and docks it back where it came from', () => {
      l.move('b', { to: 'a' });
      const home = l.stackOf('a')!.id;
      l.float('b', { x: 0.1, y: 0.1, w: 0.3, h: 0.3 });
      expect(l.isFloating('b')).toBe(true);
      expect(l.floating()[0]).toMatchObject({ x: 0.1, y: 0.1, w: 0.3, h: 0.3 });
      expect(windowsOf(l.root())).not.toContain('b');
      l.dock('b');
      expect(l.isFloating('b')).toBe(false);
      expect(l.stackOf('b')!.id).toBe(home);
    });

    it('keeps floating boxes inside the manager and above a minimum size', () => {
      l.float('a');
      const id = l.floating()[0].stack.id;
      l.moveFloat(id, { x: 2, y: -1, w: 0.01, h: 3 });
      expect(l.floating()[0]).toMatchObject({ x: 0.85, y: 0, w: 0.15, h: 1 });
    });

    it('raises a floating region on focus', () => {
      l.float('a');
      l.float('b');
      expect(l.floating()[1].z).toBeGreaterThan(l.floating()[0].z);
      l.focus('a');
      const a = l.floating().find((f) => f.stack.windows.includes('a'))!;
      const b = l.floating().find((f) => f.stack.windows.includes('b'))!;
      expect(a.z).toBeGreaterThan(b.z);
    });

    it('groups tabs into a floating region and docks the whole region', () => {
      l.float('a');
      const float = l.floating()[0].stack.id;
      l.moveToStack('b', float, 'left');
      expect(l.floating()[0].stack.windows).toEqual(['a', 'b']);
      l.moveStack(float, l.stackOf('c')!.id, 'right');
      expect(l.floating().length).toBe(0);
      expect(windowsOf(l.root()).sort()).toEqual(ids);
      expect(l.stackOf('a')!.windows).toEqual(['a', 'b']);
    });

    it('docks a floating region into the gap between two regions', () => {
      const g = layoutIn('dock', ['a', 'b', 'c']);
      // dock: a | b over c → put a flat row first
      g.reset();
      g.float('c');
      const root = g.root() as ShipWindowSplit;
      expect(root.type).toBe('row');
      g.moveStackToGap(g.floating()[0].stack.id, root.id, 0);
      const after = g.root() as ShipWindowSplit;
      expect(g.floating().length).toBe(0);
      expect(after.children.map((c) => windowsOf(c).join())).toEqual(['a', 'c', 'b']);
      expect(after.sizes.reduce((x, y) => x + y, 0)).toBeCloseTo(1);
    });

    it('moves a docked tab into a gap, even when its own region empties', () => {
      const g = layoutIn('dock', ['a', 'b', 'c']);
      g.reset();
      g.float('c');
      g.dock('c', { to: 'a' });
      const root = g.root() as ShipWindowSplit;
      g.moveToGap('b', root.id, 0);
      expect((g.root() as ShipWindowSplit).children.map((c) => windowsOf(c).join())).toEqual(['a,c', 'b']);
      g.moveToGap('c', (g.root() as ShipWindowSplit).id, 0);
      expect((g.root() as ShipWindowSplit).children.map((c) => windowsOf(c).join())).toEqual(['a', 'c', 'b']);
    });

    it('opens a closed window floating', async () => {
      await l.close('c');
      l.float('c');
      expect(l.isFloating('c')).toBe(true);
      expect(l.closed()).not.toContain('c');
    });

    it('folds floating windows back in when leaving dock mode', () => {
      l.float('a');
      l.sync(ids, 'grid');
      expect(l.floating().length).toBe(0);
      expect(windowsOf(l.root()).sort()).toEqual(ids);
    });

    it('does not float outside dock mode', () => {
      const g = layoutIn('grid');
      g.float('a');
      expect(g.floating().length).toBe(0);
    });
  });

  describe('grid modes', () => {
    it('grid never moves', () => {
      const l = layoutIn('grid');
      const before = JSON.stringify(l.root());
      l.move('a', { to: 'd' });
      expect(JSON.stringify(l.root())).toBe(before);
    });

    it('grid-move swaps on a centre drop', () => {
      const l = layoutIn('grid-move');
      l.move('a', { to: 'd' });
      expect(windowsOf(l.root())).toEqual(['d', 'b', 'c', 'a']);
    });

    it('grid-move re-tiles on an edge drop and keeps one window per tile', () => {
      const l = layoutIn('grid-move');
      l.move('a', { to: 'd', zone: 'right' });
      const stacks = stacksOf(l.root());
      expect(stacks.every((s) => s.windows.length === 1)).toBe(true);
      expect(windowsOf(l.root())).toEqual(['b', 'c', 'd', 'a']);
    });

    it('tabs only reorders', () => {
      const l = layoutIn('tabs');
      l.move('a', { to: 'c', zone: 'left', index: 3 });
      expect(l.root()?.type).toBe('stack');
      expect(windowsOf(l.root())).toEqual(['b', 'c', 'a', 'd']);
    });
  });

  describe('open / close', () => {
    it('closes, remembers it closed, and reopens beside the focused window', async () => {
      const l = layoutIn('dock');
      expect(await l.close('b')).toBe(true);
      expect(l.isOpen('b')).toBe(false);
      expect(l.closed()).toEqual(['b']);
      l.focus('c');
      l.open('b');
      expect(l.stackOf('b')!.id).toBe(l.stackOf('c')!.id);
      expect(l.focused()).toBe('b');
    });

    it('respects onBeforeClose', async () => {
      const l = createWindowLayout({ onBeforeClose: (id) => Promise.resolve(id !== 'a') });
      l.sync(ids, 'dock');
      expect(await l.close('a')).toBe(false);
      expect(await l.close('b')).toBe(true);
      expect(l.openWindows()).toEqual(['a', 'c', 'd']);
    });

    it('closing the visible tab shows its neighbour', async () => {
      const l = layoutIn('tabs');
      l.focus('b');
      await l.close('b');
      expect(l.stackOf('a')!.active).toBe('c');
    });

    it('opens a newly declared window and drops undeclared ones', () => {
      const l = layoutIn('dock', ['a', 'b']);
      l.sync(['a', 'b', 'c'], 'dock');
      expect(l.isOpen('c')).toBe(true);
      l.sync(['a', 'c'], 'dock');
      expect(l.openWindows()).toEqual(['a', 'c']);
    });

    it('a closed window stays closed when the declarations change', async () => {
      const l = layoutIn('dock', ['a', 'b']);
      await l.close('b');
      l.sync(['a', 'b', 'c'], 'dock');
      expect(l.isOpen('b')).toBe(false);
    });
  });

  describe('resize, maximize, persist', () => {
    it('resizes a split pair and clamps at the minimum', () => {
      const l = layoutIn('grid', ['a', 'b']);
      const split = l.root() as ShipWindowSplit;
      l.resize(split.id, 0, 0.7);
      expect((l.root() as ShipWindowSplit).sizes).toEqual([0.7, expect.closeTo(0.3)]);
      l.resize(split.id, 0, 0.01, 0.1);
      expect((l.root() as ShipWindowSplit).sizes[0]).toBeCloseTo(0.1);
    });

    it('maximizes and restores', () => {
      const l = layoutIn('dock');
      l.toggleMaximize('c');
      expect(l.maximized()).toBe('c');
      expect(l.focused()).toBe('c');
      l.toggleMaximize('c');
      expect(l.maximized()).toBe(null);
    });

    it('switching tabs in the maximized region keeps it maximized', () => {
      const l = layoutIn('dock');
      l.move('b', { to: 'a' });
      l.maximize('a');
      l.focus('b');
      expect(l.maximized()).toBe('b');
      l.focus('c');
      expect(l.maximized()).toBe(null);
    });

    it('keeps a window in one place when a restored layout lists it twice', () => {
      const r = createWindowLayout({
        initial: {
          root: {
            type: 'row',
            id: 'r',
            sizes: [0.5, 0.5],
            children: [
              { type: 'stack', id: 's1', windows: ['a', 'b'], active: 'a' },
              { type: 'stack', id: 's2', windows: ['a'], active: 'a' },
            ],
          },
          floating: [
            { stack: { type: 'stack', id: 'f', windows: ['b', 'c'], active: 'b' }, x: 0, y: 0, w: 0.5, h: 0.5, z: 1 },
          ],
        },
      });
      r.sync(['a', 'b', 'c'], 'dock');
      expect(stacksOf(r.root()).map((st) => st.windows)).toEqual([['a', 'b']]);
      expect(r.floating().map((f) => [f.stack.windows, f.stack.active])).toEqual([[['c'], 'c']]);
    });

    it('round-trips through JSON, ignoring junk', () => {
      const l = layoutIn('dock');
      l.float('a', { x: 0.2, y: 0.2, w: 0.4, h: 0.4 });
      l.move('c', { to: 'b' });
      const saved = JSON.parse(JSON.stringify(l.toJSON()));
      saved.root.children.push({ type: 'nope' });
      const r = createWindowLayout({ initial: saved });
      r.sync(ids, 'dock');
      expect(r.state().root).toEqual(l.state().root);
      expect(r.floating()).toEqual(l.floating());
    });

    it('persists to localStorage', () => {
      localStorage.removeItem('wm-test');
      const l = createWindowLayout({ storageKey: 'wm-test' });
      l.sync(ids, 'dock');
      l.move('a', { to: 'b' });
      const r = createWindowLayout({ storageKey: 'wm-test' });
      r.sync(ids, 'dock');
      expect(r.stackOf('a')!.windows).toEqual(['b', 'a']);
      localStorage.removeItem('wm-test');
    });
  });
});

@Component({
  template: `
    <sh-window-manager [mode]="mode()" [layout]="layout" style="height: 400px; width: 600px">
      <sh-window id="one">
        <ng-container tab>
          <span aria-hidden="true">house</span>
          <b class="one-tab">One</b>
        </ng-container>
        <input class="field" />
      </sh-window>
      <sh-window id="two" label="Two"><p class="two">Two</p></sh-window>
      @if (showThree()) {
        <sh-window id="three" label="Three" [closable]="false"><p>Three</p></sh-window>
      }
    </sh-window-manager>
  `,
  imports: [ShipWindowManager, ShipWindow],
})
class Host {
  mode = signal<ShipWindowMode>('dock');
  showThree = signal(true);
  layout = createWindowLayout();
}

describe('ShipWindowManager', () => {
  let fixture: ComponentFixture<Host>;
  let host: Host;
  let el: HTMLElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [Host] }).compileComponents();
    fixture = TestBed.createComponent(Host);
    host = fixture.componentInstance;
    el = fixture.nativeElement;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  const tabs = () => [...el.querySelectorAll<HTMLElement>('.sh-window-tab')];
  const render = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  it('projects tab content into the tab and keeps the rest in the panel', () => {
    const tab = tabs()[0];
    expect(tab.querySelector('.one-tab')).toBeTruthy();
    const panel = el.querySelector<HTMLElement>('#' + tab.getAttribute('aria-controls'))!;
    expect(panel.querySelector('.field')).toBeTruthy();
    expect(panel.querySelector('.one-tab')).toBeNull();
    // Without a `label`, the accessible name comes from the tab content.
    const actions = el.querySelector<HTMLElement>('.sh-window-action')!;
    expect(actions.getAttribute('aria-label')).toBe('Undock One');
  });

  it('moves projected tab content along with its window', async () => {
    const field = el.querySelector<HTMLInputElement>('.field')!;
    const mark = el.querySelector('.one-tab')!;
    host.layout.moveToStack('one', host.layout.stackOf('two')!.id, 'right');
    await render();
    const tab = tabs().find((t) => t.dataset['window'] === 'one')!;
    expect(tab.querySelector('.one-tab')).toBe(mark);
    expect(el.querySelector('.field')).toBe(field);
  });

  it('renders a tab and a panel per window with linked ARIA', () => {
    expect(tabs().map((t) => t.querySelector('.sh-window-tab-content')!.textContent!.trim())).toEqual([
      'houseOne',
      'Two',
      'Three',
    ]);
    const tab = tabs()[0];
    const panel = el.querySelector<HTMLElement>('#' + tab.getAttribute('aria-controls'))!;
    expect(panel.getAttribute('role')).toBe('tabpanel');
    expect(panel.getAttribute('aria-labelledby')).toBe(tab.id);
    expect(panel.querySelector('input.field')).toBeTruthy();
  });

  it('keeps window state when the window moves', async () => {
    const input = el.querySelector<HTMLInputElement>('input.field')!;
    input.value = 'kept';
    host.layout.move('one', { to: 'two', zone: 'bottom' });
    await render();
    host.layout.float('one');
    await render();
    const after = el.querySelector<HTMLInputElement>('input.field')!;
    expect(after).toBe(input);
    expect(after.value).toBe('kept');
    expect(after.closest('.sh-window-float')).toBeTruthy();
  });

  it('hides the inactive tabs of a region', async () => {
    host.layout.move('two', { to: 'one' });
    await render();
    const panels = [...el.querySelectorAll<HTMLElement>('.sh-window-panel')];
    const two = panels.find((p) => p.dataset['window'] === 'two')!;
    const one = panels.find((p) => p.dataset['window'] === 'one')!;
    expect(two.hidden).toBe(false);
    expect(one.hidden).toBe(true);
  });

  it('switches tabs with the arrow keys and closes with Delete', async () => {
    host.mode.set('tabs');
    await render();
    tabs()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await render();
    expect(host.layout.stackOf('two')!.active).toBe('two');
    tabs()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    await render();
    expect(host.layout.isOpen('two')).toBe(false);
  });

  it('respects windowClosable', async () => {
    const three = tabs().find((t) => t.textContent!.includes('Three'))!;
    expect(three.querySelector('.sh-window-tab-close')).toBeNull();
    three.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    await render();
    expect(host.layout.isOpen('three')).toBe(true);
  });

  it('removes a window whose template goes away', async () => {
    host.showThree.set(false);
    await render();
    expect(tabs().length).toBe(2);
    expect(el.querySelectorAll('.sh-window-panel').length).toBe(2);
  });

  it('resizes with the keyboard on a gutter', async () => {
    host.mode.set('grid');
    await render();
    const gutter = el.querySelector<HTMLElement>('.sh-window-gutter')!;
    expect(gutter.getAttribute('role')).toBe('separator');
    const before = Number(gutter.getAttribute('aria-valuenow'));
    gutter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await render();
    expect(Number(el.querySelector('.sh-window-gutter')!.getAttribute('aria-valuenow'))).toBeGreaterThan(before);
  });

  it('undocks and docks from the strip button', async () => {
    const undock = el.querySelector<HTMLButtonElement>('.sh-window-action')!;
    expect(undock.getAttribute('aria-label')).toContain('Undock');
    undock.click();
    await render();
    expect(el.querySelectorAll('.sh-window-float').length).toBe(1);
    el.querySelector<HTMLButtonElement>('.sh-window-float .sh-window-action')!.click();
    await render();
    expect(el.querySelectorAll('.sh-window-float').length).toBe(0);
    expect(allStacks(host.layout.state()).length).toBeGreaterThan(0);
  });

  it('leaves Escape inside a window to its content', async () => {
    host.layout.maximize('one');
    await render();
    el.querySelector<HTMLInputElement>('input.field')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
    await render();
    expect(host.layout.maximized()).toBe('one');
  });

  it('copes with stack ids that are not valid in a selector', async () => {
    const odd = createWindowLayout({
      initial: { root: { type: 'stack', id: 'my"stack\\x', windows: ['one', 'two', 'three'], active: 'two' } },
    });
    host.layout = odd;
    fixture.componentRef.changeDetectorRef.markForCheck();
    await render();
    const two = [...el.querySelectorAll<HTMLElement>('.sh-window-panel')].find((p) => p.dataset['window'] === 'two')!;
    expect(two.closest('.sh-window-body')).toBeTruthy();
    expect(two.hidden).toBe(false);
  });

  it('maximizes on double-click and restores on Escape', async () => {
    tabs()[1].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await render();
    expect(el.querySelector('sh-window-manager')!.classList).toContain('maximized');
    expect(el.querySelectorAll('.sh-window-stack').length).toBe(1);
    tabs()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await render();
    expect(host.layout.maximized()).toBe(null);
  });
});
