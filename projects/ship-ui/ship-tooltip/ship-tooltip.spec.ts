import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShipTooltip } from './ship-tooltip';

@Component({
  imports: [ShipTooltip],
  template: `
    <button shTooltip="First tooltip">First</button>
    <button shTooltip="Second tooltip">Second</button>
  `,
})
class TestHost {}

describe('ShipTooltip cleanup', () => {
  let fixture: ComponentFixture<TestHost>;
  let buttons: NodeListOf<HTMLButtonElement>;
  const openPopovers = new Set<HTMLElement>();
  const showDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'showPopover');
  const hideDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'hidePopover');
  const wrappers = () => fixture.nativeElement.querySelectorAll('sh-tooltip-wrapper');

  function enter(index = 0) {
    buttons[index].dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    vi.advanceTimersByTime(1);
    fixture.detectChanges();
  }

  function leave(index = 0, elapsed = 50) {
    buttons[index].dispatchEvent(new MouseEvent('mouseleave'));
    vi.advanceTimersByTime(elapsed);
    fixture.detectChanges();
  }

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'queueMicrotask'] });
    // jsdom has no native popover implementation. Track the public browser API
    // calls so a retained, hidden wrapper cannot masquerade as an open tooltip.
    vi.stubGlobal('CSS', { supports: () => true });
    Object.defineProperty(HTMLElement.prototype, 'showPopover', {
      configurable: true,
      value(this: HTMLElement) {
        openPopovers.add(this);
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'hidePopover', {
      configurable: true,
      value(this: HTMLElement) {
        openPopovers.delete(this);
      },
    });
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();
    buttons = fixture.nativeElement.querySelectorAll('button');
  });

  afterEach(() => {
    fixture?.destroy();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (showDescriptor) Object.defineProperty(HTMLElement.prototype, 'showPopover', showDescriptor);
    else delete (HTMLElement.prototype as Partial<HTMLElement>).showPopover;
    if (hideDescriptor) Object.defineProperty(HTMLElement.prototype, 'hidePopover', hideDescriptor);
    else delete (HTMLElement.prototype as Partial<HTMLElement>).hidePopover;
    openPopovers.clear();
  });

  it('reopens after closing starts and survives the old cleanup deadline', () => {
    enter();
    const closing = wrappers()[0];
    expect(openPopovers.has(closing)).toBe(true);
    leave();
    expect(wrappers()).toHaveLength(1);
    expect(openPopovers.has(closing)).toBe(false);
    expect(buttons[0].classList.contains('active')).toBe(false);

    enter();
    expect(openPopovers.has(wrappers()[0])).toBe(true);
    vi.advanceTimersByTime(150);
    fixture.detectChanges();
    expect(wrappers()).toHaveLength(1);
    expect(openPopovers.has(wrappers()[0])).toBe(true);
    expect(buttons[0].classList.contains('active')).toBe(true);

    leave(0, 150);
    expect(wrappers()).toHaveLength(0);
  });

  it('keeps the tooltip open when returning before closing starts', () => {
    enter();
    const original = wrappers()[0];
    leave(0, 25);
    enter();
    vi.advanceTimersByTime(150);
    expect(wrappers()[0]).toBe(original);
    expect(openPopovers.has(original)).toBe(true);
  });

  it('switches elements during cleanup without destroying the new tooltip', () => {
    enter();
    leave();
    enter(1);
    vi.advanceTimersByTime(150);
    fixture.detectChanges();
    expect(wrappers()).toHaveLength(1);
    expect(wrappers()[0].textContent).toContain('Second tooltip');
    expect(openPopovers.has(wrappers()[0])).toBe(true);
    expect(buttons[0].classList.contains('active')).toBe(false);
    leave(1, 150);
    expect(wrappers()).toHaveLength(0);
  });
});
