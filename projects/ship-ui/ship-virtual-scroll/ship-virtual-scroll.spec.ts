import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ShipVirtualItem, ShipVirtualScroll } from './ship-virtual-scroll';

const ROW_PX = 30;
const VIEWPORT_PX = 300;
const OVERSCAN_PX = 60;

@Component({
  imports: [ShipVirtualScroll, ShipVirtualItem],
  template: `
    <sh-virtual-scroll [items]="items()" [overscan]="${OVERSCAN_PX}">
      <ng-template shVirtualItem let-item let-i="index">
        <div class="row" [attr.data-index]="i">{{ item }}</div>
      </ng-template>
    </sh-virtual-scroll>
  `,
})
class Host {
  items = signal(Array.from({ length: 10_000 }, (_, i) => 'Item ' + i));
}

/**
 * jsdom has no layout: give rows a fixed 30px box positioned by their list
 * index, and the viewport a 300px client height with a writable scrollTop.
 */
const proto = HTMLElement.prototype;
const originals = {
  offsetTop: Object.getOwnPropertyDescriptor(proto, 'offsetTop')!,
  offsetHeight: Object.getOwnPropertyDescriptor(proto, 'offsetHeight')!,
};

function fakeLayout() {
  Object.defineProperty(proto, 'offsetTop', {
    configurable: true,
    get(this: HTMLElement) {
      const i = this.dataset['index'];
      return i === undefined ? 0 : Number(i) * ROW_PX;
    },
  });
  Object.defineProperty(proto, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('row') ? ROW_PX : 0;
    },
  });
}

function restoreLayout() {
  Object.defineProperty(proto, 'offsetTop', originals.offsetTop);
  Object.defineProperty(proto, 'offsetHeight', originals.offsetHeight);
}

describe('ShipVirtualScroll', () => {
  let fixture: ComponentFixture<Host>;
  let viewport: HTMLElement;
  let list: HTMLElement;
  let style: HTMLStyleElement;
  let scrollTop = 0;

  const rows = () => Array.from(fixture.nativeElement.querySelectorAll('.row')) as HTMLElement[];
  const indexes = () => rows().map((r) => Number(r.dataset['index']));

  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
  };

  beforeEach(async () => {
    fakeLayout();
    // jsdom may not apply the component stylesheet; make the viewport resolvable as the scroller.
    style = document.createElement('style');
    style.textContent = 'sh-virtual-scroll .viewport { overflow-y: auto; }';
    document.head.appendChild(style);
    fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    viewport = fixture.nativeElement.querySelector('sh-virtual-scroll .viewport');
    list = viewport.querySelector('.items')!;
    scrollTop = 0;
    // The list sits at the top of the viewport's content: its rect moves up as the viewport scrolls.
    list.getBoundingClientRect = () => ({ top: -scrollTop, left: 0 }) as DOMRect;
    viewport.getBoundingClientRect = () => ({ top: 0, left: 0 }) as DOMRect;
    Object.defineProperty(viewport, 'clientHeight', { configurable: true, get: () => VIEWPORT_PX });
    Object.defineProperty(viewport, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (v: number) => (scrollTop = v),
    });
    viewport.dispatchEvent(new Event('scroll'));
    await new Promise((r) => setTimeout(r, 50));
    await settle();
  });

  afterEach(() => {
    fixture.destroy();
    style.remove();
    restoreLayout();
  });

  it('renders only the visible window of 10,000 items', () => {
    const count = rows().length;
    // (300px viewport + 60px overscan) / 30px rows, plus the partially visible edge row
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThanOrEqual(Math.ceil((VIEWPORT_PX + 2 * OVERSCAN_PX) / ROW_PX) + 1);
    expect(indexes()[0]).toBe(0);
    expect(rows()[0].textContent).toContain('Item 0');
  });

  it('pads for the unmounted rows so the scroll height matches the full list', () => {
    const padBottom = parseFloat(list.style.paddingBottom);
    expect(padBottom + rows().length * ROW_PX).toBe(10_000 * ROW_PX);
  });

  it('swaps the rendered rows when scrolled', async () => {
    viewport.scrollTop = 5_000 * ROW_PX;
    viewport.dispatchEvent(new Event('scroll'));
    await new Promise((r) => setTimeout(r, 50));
    await settle();

    const idx = indexes();
    expect(idx.length).toBeLessThanOrEqual(Math.ceil((VIEWPORT_PX + 2 * OVERSCAN_PX) / ROW_PX) + 1);
    expect(idx[0]).toBe(5_000 - OVERSCAN_PX / ROW_PX);
    expect(idx).toContain(5_000);
    expect(idx).not.toContain(0);
    expect(parseFloat(list.style.paddingTop)).toBe(idx[0] * ROW_PX);
    expect(fixture.nativeElement.textContent).toContain('Item 5000');
  });

  it('follows changes to the item list', async () => {
    fixture.componentInstance.items.set(['a', 'b', 'c']);
    await settle();
    expect(rows().map((r) => r.textContent?.trim())).toEqual(['a', 'b', 'c']);
  });
});
