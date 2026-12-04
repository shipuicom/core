import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShipTooltip } from './ship-tooltip';

@Component({
  imports: [ShipTooltip],
  template: `
    <button shTooltip="First tooltip">First</button>
    <button shTooltip="Second tooltip">Second</button>
    <button shTooltip="Described" aria-describedby="consumer-hint">Third</button>
    <button shTooltip="Icon only"><span aria-hidden="true">*</span></button>
  `,
})
class TestHost {}

describe('ShipTooltip cleanup', () => {
  let fixture: ComponentFixture<TestHost>;
  let buttons: NodeListOf<HTMLButtonElement>;
  const openPopovers = new Set<HTMLElement>();
  const showDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'showPopover');
  const hideDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'hidePopover');
  // jsdom's :focus-visible heuristic depends on prior events; pin it per test.
  let focusVisible = true;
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
    focusVisible = true;
    const matches = Element.prototype.matches;
    vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) {
      return selector === ':focus-visible' ? focusVisible && document.activeElement === this : matches.call(this, selector);
    });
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

  function focus(index = 0) {
    buttons[index].focus();
    fixture.detectChanges();
    vi.advanceTimersByTime(1);
    fixture.detectChanges();
  }

  function escape(target: EventTarget = buttons[0]) {
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    const propagated = vi.fn();
    document.addEventListener('keydown', propagated);
    target.dispatchEvent(event);
    document.removeEventListener('keydown', propagated);
    fixture.detectChanges();
    return { event, propagated };
  }

  it('opens on keyboard focus and closes on blur', () => {
    focus();
    expect(wrappers()).toHaveLength(1);
    expect(openPopovers.has(wrappers()[0])).toBe(true);
    expect(buttons[0].classList.contains('active')).toBe(true);

    buttons[0].blur();
    fixture.detectChanges();
    expect(wrappers()).toHaveLength(0);
    expect(buttons[0].classList.contains('active')).toBe(false);
  });

  it('stays open while focused after the pointer leaves', () => {
    focus();
    enter();
    leave(0, 150);
    expect(wrappers()).toHaveLength(1);
    buttons[0].blur();
    expect(wrappers()).toHaveLength(0);
  });

  it('ignores focus that is not :focus-visible (mouse click)', () => {
    focusVisible = false;
    focus();
    expect(wrappers()).toHaveLength(0);
  });

  it('closes on Escape when focused or hovered without stopping propagation', () => {
    focus();
    const { event, propagated } = escape();
    expect(wrappers()).toHaveLength(0);
    expect(propagated).toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);

    enter(1);
    expect(wrappers()).toHaveLength(1);
    escape(document.body);
    expect(wrappers()).toHaveLength(0);
  });

  it('leaves Escape alone when no tooltip is open', () => {
    const { event, propagated } = escape();
    expect(propagated).toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('links the tooltip via aria-describedby while open', () => {
    expect(buttons[0].hasAttribute('aria-describedby')).toBe(false);
    focus();
    const wrapper = wrappers()[0] as HTMLElement;
    expect(wrapper.getAttribute('role')).toBe('tooltip');
    expect(wrapper.id).toMatch(/^sh-tooltip-/);
    expect(buttons[0].getAttribute('aria-describedby')).toBe(wrapper.id);

    escape();
    expect(buttons[0].hasAttribute('aria-describedby')).toBe(false);

    enter();
    expect(buttons[0].getAttribute('aria-describedby')).toBe(wrappers()[0].id);
    fixture.destroy();
    expect(buttons[0].hasAttribute('aria-describedby')).toBe(false);
  });

  it('keeps the same id across re-opens', () => {
    focus();
    const id = wrappers()[0].id;
    buttons[0].blur();
    focus();
    expect(wrappers()[0].id).toBe(id);
  });

  it("preserves the consumer's aria-describedby ids", () => {
    focus(2);
    const id = wrappers()[0].id;
    expect(buttons[2].getAttribute('aria-describedby')).toBe(`consumer-hint ${id}`);
    buttons[2].blur();
    fixture.detectChanges();
    expect(buttons[2].getAttribute('aria-describedby')).toBe('consumer-hint');
  });

  it('does not describe a host the tooltip already labels', () => {
    expect(buttons[3].getAttribute('aria-label')).toBe('Icon only');
    focus(3);
    expect(wrappers()).toHaveLength(1);
    expect(buttons[3].hasAttribute('aria-describedby')).toBe(false);
  });
});
