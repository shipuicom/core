import { Component, inject, input } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ShipA11yAnnouncerService } from '@ship-ui/core/ship-a11y-announcer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShipAlert } from './ship-alert';
import { ShipAlertContainer } from './ship-alert-container';
import { ShipAlertService } from './ship-alert.service';

@Component({
  imports: [ShipAlertContainer],
  template: `<sh-alert-container [alertService]="alertService" />`,
})
class ToastHost {
  alertService = inject(ShipAlertService);
}

@Component({
  imports: [ShipAlert],
  template: `<sh-alert [color]="color()">Hello</sh-alert>`,
})
class StandaloneHost {
  color = input<string | null>(null);
}

const STATE_ICONS: Record<string, string> = {
  error: 'warning-octagon',
  warn: 'warning',
  success: 'check-circle',
  primary: 'info',
  question: 'question',
};

describe('ShipAlert', () => {
  describe('standalone', () => {
    it.each([
      ['error', 'alert'],
      ['warn', 'alert'],
      ['success', 'status'],
      ['primary', 'status'],
    ])('color=%s gets the right icon and role=%s', (color, role) => {
      const fixture = TestBed.createComponent(StandaloneHost);
      fixture.componentRef.setInput('color', color);
      fixture.detectChanges();

      const el: HTMLElement = fixture.nativeElement.querySelector('sh-alert');
      expect(el.getAttribute('role')).toBe(role);
      expect(el.querySelector('.state-icon')?.textContent?.trim()).toBe(STATE_ICONS[color]);
    });
  });

  describe('toasts', () => {
    let fixture: ComponentFixture<ToastHost>;
    let service: ShipAlertService;
    let announce: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      vi.useFakeTimers();
      announce = vi.spyOn(TestBed.inject(ShipA11yAnnouncerService), 'announce');
      fixture = TestBed.createComponent(ToastHost);
      service = fixture.componentInstance.alertService;
      fixture.detectChanges();
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    function toasts(): HTMLElement[] {
      return Array.from(fixture.nativeElement.querySelectorAll('sh-alert'));
    }

    function toastTitled(title: string): HTMLElement | undefined {
      return toasts().find((el) => el.querySelector('.title')?.textContent?.trim() === title);
    }

    it.each(Object.entries(STATE_ICONS))('a %s toast shows the %s icon and colour', (type, icon) => {
      service.addAlert({ type: type as never, title: 'Hi' });
      fixture.detectChanges();

      const el = toasts()[0];
      expect(el.querySelector('.state-icon')?.textContent?.trim()).toBe(icon);
      expect(el.classList).toContain(type);
      expect(el.classList).toContain('sh-sheet');
    });

    it.each([
      ['error', 'assertive'],
      ['warn', 'assertive'],
      ['success', 'polite'],
      ['primary', 'polite'],
    ])('a %s toast is announced exactly once, %s', (type, politeness) => {
      service.addAlert({ type: type as never, title: 'Saved', content: 'All good' });
      fixture.detectChanges();

      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith('Saved. All good', politeness);

      // The toast itself must not be a second live region.
      const el = toasts()[0];
      expect(el.hasAttribute('role')).toBe(false);
      expect(el.hasAttribute('aria-live')).toBe(false);
      expect(el.querySelector('[role="alert"], [role="status"], [aria-live]')).toBeNull();
    });

    it('removeAlert plays the exit animation, then removes the toast', () => {
      service.success('Bye');
      fixture.detectChanges();
      const id = service.alertHistory()[0].id;

      service.removeAlert(id);
      fixture.detectChanges();
      expect(service.alertHistory()[0].animateOut).toBe(true);
      expect(toasts()[0].classList).toContain('animate-out');

      vi.advanceTimersByTime(400);
      fixture.detectChanges();
      expect(service.alertHistory()).toHaveLength(0);
      expect(toasts()).toHaveLength(0);
    });

    it('removeAlert removes immediately under prefers-reduced-motion', () => {
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query }));
      service.success('Bye');
      service.removeAlert(service.alertHistory()[0].id);
      expect(service.alertHistory()).toHaveLength(0);
    });

    it('the close control is a keyboard-reachable button with an accessible name', () => {
      service.success('Closable');
      fixture.detectChanges();

      const button = toasts()[0].querySelector<HTMLButtonElement>('button.close-icon');
      expect(button).toBeTruthy();
      expect(button!.type).toBe('button');
      expect(button!.getAttribute('aria-label')).toBe('Dismiss');
      expect(button!.tabIndex).toBe(0);

      button!.focus();
      expect(document.activeElement).toBe(button);
      button!.click(); // what Enter/Space do on a native button
      fixture.detectChanges();
      expect(service.alertHistory()[0].animateOut).toBe(true);
    });

    it('tracks toasts by id, so prepending keeps existing DOM nodes', () => {
      service.success('first');
      fixture.detectChanges();
      const first = toastTitled('first');

      service.success('second');
      fixture.detectChanges();

      expect(toasts()).toHaveLength(2);
      expect(toastTitled('first')).toBe(first);
    });
  });
});
