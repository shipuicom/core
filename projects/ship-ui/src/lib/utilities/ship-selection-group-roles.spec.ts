import { describe, beforeEach, it, expect } from 'vitest';
import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SHIP_CONFIG } from '@ship-ui/core';
import { ShipButtonGroup } from '../../../ship-button-group/ship-button-group';
import { ShipStepper } from '../../../ship-stepper/ship-stepper';
import { ShipTabs } from '../../../ship-tabs/ship-tabs';

// The same markup in every group: two valued items and one plain button. Groups whose items carry a role (tabs,
// steppers) treat the plain button as a tab in the roving set; sh-button-group, which sets no item role, leaves it a
// normal button. Guards the role check in ShipSelectionGroup.isSelectableItem.
@Component({
  imports: [ShipTabs, ShipStepper, ShipButtonGroup],
  template: `
    <sh-tabs id="tabs" [(value)]="tab">
      <button value="a">A</button>
      <button value="b">B</button>
      <button class="plain">Plain</button>
    </sh-tabs>
    <sh-stepper id="stepper" [(value)]="step">
      <button value="a">A</button>
      <button value="b">B</button>
      <button class="plain">Plain</button>
    </sh-stepper>
    <sh-button-group id="group" [(value)]="choice">
      <button value="a">A</button>
      <button value="b">B</button>
      <button class="plain">Plain</button>
    </sh-button-group>
  `,
})
class Host {
  tab = signal<string | null>('a');
  step = signal<string | null>('a');
  choice = signal<string | null>('a');
}

describe('ShipSelectionGroup item roles', () => {
  let fixture: ComponentFixture<Host>;
  const el = (sel: string) => fixture.nativeElement.querySelector(sel) as HTMLElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Host],
      providers: [{ provide: SHIP_CONFIG, useValue: {} }],
    }).compileComponents();
    fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  async function press(target: HTMLElement, key: string) {
    target.focus();
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    fixture.detectChanges();
    await fixture.whenStable();
  }

  for (const id of ['tabs', 'stepper']) {
    describe(`sh-${id === 'tabs' ? 'tabs' : 'stepper'}`, () => {
      it('keeps a value-less item in the roving set as an unselected tab', () => {
        const plain = el(`#${id} .plain`);
        expect(el(`#${id}`).getAttribute('role')).toBe('tablist');
        expect(plain.getAttribute('role')).toBe('tab');
        expect(plain.getAttribute('aria-selected')).toBe('false');
        expect(plain.getAttribute('tabindex')).toBe('-1');
        expect(el(`#${id} [value="a"]`).getAttribute('tabindex')).toBe('0');
        expect(el(`#${id} [value="b"]`).getAttribute('tabindex')).toBe('-1');
      });

      it('still handles arrow keys pressed on a value-less item', async () => {
        // The key is not ignored as it is on a plain sh-button-group button: roving resumes from the selected tab.
        await press(el(`#${id} .plain`), 'ArrowRight');
        expect(document.activeElement).toBe(el(`#${id} [value="b"]`));
      });

      it('roves and selects between valued items as before', async () => {
        await press(el(`#${id} [value="a"]`), 'ArrowRight');
        expect(document.activeElement).toBe(el(`#${id} [value="b"]`));
        expect(id === 'tabs' ? fixture.componentInstance.tab() : fixture.componentInstance.step()).toBe('b');
      });
    });
  }

  it('sh-button-group leaves the same plain button alone', () => {
    const plain = el('#group .plain');
    expect(plain.hasAttribute('role')).toBe(false);
    expect(plain.hasAttribute('aria-pressed')).toBe(false);
    expect(plain.hasAttribute('tabindex')).toBe(false);
    expect(el('#group [value="a"]').getAttribute('aria-pressed')).toBe('true');
  });
});
