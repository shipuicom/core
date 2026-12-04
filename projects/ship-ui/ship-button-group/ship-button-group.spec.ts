import { describe, beforeEach, it, expect } from 'vitest';
import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ShipButtonGroup } from './ship-button-group';
import { SHIP_CONFIG, ShipButtonGroupVariant, ShipSize } from '@ship-ui/core';

@Component({
  template: `
    <sh-button-group
      [value]="value()"
      (valueChange)="value.set($event)"
      [variant]="variant()"
      [size]="size()">
      <button value="btn1" id="btn1">Button 1</button>
      <button value="btn2" id="btn2">Button 2</button>
      <button value="btn3" id="btn3">Button 3</button>
    </sh-button-group>
  `,
  imports: [ShipButtonGroup],
  standalone: true,
})
class TestHostComponent {
  value = signal<string | null>('btn1');
  variant = signal<ShipButtonGroupVariant | null>(null);
  size = signal<ShipSize | null>(null);
}

describe('ShipButtonGroup', () => {
  let fixture: ComponentFixture<TestHostComponent>;
  let hostComponent: TestHostComponent;
  let groupComponent: ShipButtonGroup;
  let groupDebugEl: any;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TestHostComponent],
      providers: [
        {
          provide: SHIP_CONFIG,
          useValue: {},
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(TestHostComponent);
    hostComponent = fixture.componentInstance;
    fixture.detectChanges();

    groupDebugEl = fixture.debugElement.query(By.directive(ShipButtonGroup));
    groupComponent = groupDebugEl.componentInstance;
  });

  it('should create and apply role="group"', async () => {
    fixture.detectChanges();
    await fixture.whenStable();

    expect(groupComponent).toBeTruthy();
    expect(groupDebugEl.nativeElement.getAttribute('role')).toBe('group');
  });

  it('should set active class, aria-pressed and tabindex on active button', async () => {
    fixture.detectChanges();
    await fixture.whenStable();

    const hostEl = groupDebugEl.nativeElement;
    const btn1 = hostEl.querySelector('#btn1');
    const btn2 = hostEl.querySelector('#btn2');

    expect(btn1.classList.contains('active')).toBe(true);
    expect(btn1.getAttribute('aria-pressed')).toBe('true');
    expect(btn1.getAttribute('tabindex')).toBe('0');

    expect(btn2.classList.contains('active')).toBe(false);
    expect(btn2.getAttribute('aria-pressed')).toBe('false');
    expect(btn2.getAttribute('tabindex')).toBe('-1');
  });

  it('should update active selection on button click', async () => {
    const hostEl = groupDebugEl.nativeElement;
    const btn2 = hostEl.querySelector('#btn2') as HTMLButtonElement;

    btn2.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(hostComponent.value()).toBe('btn2');
    expect(btn2.classList.contains('active')).toBe(true);
    expect(btn2.getAttribute('aria-pressed')).toBe('true');
  });
});

@Component({
  template: `
    <sh-button-group>
      <button id="cut">Cut</button>
      <button id="copy"><span>Copy</span></button>
      <button id="paste" aria-pressed="true">Paste</button>
    </sh-button-group>
  `,
  imports: [ShipButtonGroup],
  standalone: true,
})
class PlainHostComponent {}

@Component({
  template: `
    <sh-button-group [(value)]="value">
      <button value="left" id="left">Left</button>
      <button value="right" id="right">Right</button>
      <button id="reset">Reset</button>
    </sh-button-group>
  `,
  imports: [ShipButtonGroup],
  standalone: true,
})
class MixedHostComponent {
  value = signal<string | null>('left');
}

describe('ShipButtonGroup with plain action buttons', () => {
  // Projected items reach the group through a MutationObserver, so let it
  // fire and the stamping effect re-run before asserting.
  const settle = async (fixture: ComponentFixture<unknown>) => {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    await fixture.whenStable();
  };

  const key = (el: HTMLElement, k: string) => {
    const event = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
    el.dispatchEvent(event);
    return event;
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PlainHostComponent, MixedHostComponent],
      providers: [{ provide: SHIP_CONFIG, useValue: {} }],
    }).compileComponents();
  });

  it('leaves value-less buttons as normal tab stops without pressed state', async () => {
    const fixture = TestBed.createComponent(PlainHostComponent);
    await settle(fixture);
    const host: HTMLElement = fixture.nativeElement;

    for (const id of ['cut', 'copy']) {
      const btn = host.querySelector<HTMLButtonElement>('#' + id)!;
      expect(btn.hasAttribute('tabindex')).toBe(false);
      expect(btn.hasAttribute('aria-pressed')).toBe(false);
      expect(btn.tabIndex).toBe(0);
      expect(btn.classList.contains('active')).toBe(false);
    }
  });

  it("preserves a consumer's own aria-pressed", async () => {
    const fixture = TestBed.createComponent(PlainHostComponent);
    await settle(fixture);

    const paste = fixture.nativeElement.querySelector('#paste') as HTMLButtonElement;
    expect(paste.getAttribute('aria-pressed')).toBe('true');
    expect(paste.hasAttribute('tabindex')).toBe(false);
  });

  it('does not hijack arrow keys on plain buttons', async () => {
    const fixture = TestBed.createComponent(PlainHostComponent);
    await settle(fixture);

    const cut = fixture.nativeElement.querySelector('#cut') as HTMLButtonElement;
    cut.focus();
    const event = key(cut, 'ArrowRight');
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(cut);
  });

  it('keeps valued buttons roving with one tab stop and plain ones tabbable in a mixed group', async () => {
    const fixture = TestBed.createComponent(MixedHostComponent);
    await settle(fixture);
    const host: HTMLElement = fixture.nativeElement;
    const left = host.querySelector<HTMLButtonElement>('#left')!;
    const right = host.querySelector<HTMLButtonElement>('#right')!;
    const reset = host.querySelector<HTMLButtonElement>('#reset')!;

    expect(left.getAttribute('tabindex')).toBe('0');
    expect(left.getAttribute('aria-pressed')).toBe('true');
    expect(right.getAttribute('tabindex')).toBe('-1');
    expect(right.getAttribute('aria-pressed')).toBe('false');
    expect(reset.hasAttribute('tabindex')).toBe(false);
    expect(reset.hasAttribute('aria-pressed')).toBe(false);

    left.focus();
    key(left, 'ArrowRight');
    await settle(fixture);
    expect(fixture.componentInstance.value()).toBe('right');
    expect(document.activeElement).toBe(right);

    // Wraps past the plain button back to the first valued one.
    key(right, 'ArrowRight');
    await settle(fixture);
    expect(document.activeElement).toBe(left);
    expect(reset.hasAttribute('aria-pressed')).toBe(false);
  });

  it('clicking a plain button does not change the value', async () => {
    const fixture = TestBed.createComponent(MixedHostComponent);
    await settle(fixture);

    (fixture.nativeElement.querySelector('#reset') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.componentInstance.value()).toBe('left');
  });
});
