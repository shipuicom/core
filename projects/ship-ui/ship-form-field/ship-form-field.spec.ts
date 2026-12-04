import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShipFormField } from './ship-form-field';
import { ShipFormFieldPopover } from './ship-form-field-popover';

@Component({
  standalone: true,
  imports: [ShipFormField],
  template: `
    <sh-form-field>
      <label>Notes</label>
      <textarea>Some text</textarea>
    </sh-form-field>
  `,
})
class FormFieldHost {}

@Component({
  standalone: true,
  imports: [ShipFormFieldPopover],
  template: `
    <sh-form-field-popover>
      <label>Notes</label>
      <textarea>Some text</textarea>
    </sh-form-field-popover>
  `,
})
class FormFieldPopoverHost {}

describe('textarea autosize fallback (no field-sizing support)', () => {
  beforeEach(() => {
    const supports = CSS.supports.bind(CSS);
    vi.spyOn(CSS, 'supports').mockImplementation(((...args: [string, string?]) =>
      args[0] === 'field-sizing' ? false : supports(...(args as [string, string]))) as typeof CSS.supports);
    vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockReturnValue(72);
  });

  afterEach(() => vi.restoreAllMocks());

  for (const [name, host] of [
    ['sh-form-field', FormFieldHost],
    ['sh-form-field-popover', FormFieldPopoverHost],
  ] as const) {
    it(`${name} sizes the textarea without stealing focus`, async () => {
      const fixture = TestBed.createComponent(host);
      fixture.detectChanges();
      await fixture.whenStable();

      const textarea: HTMLTextAreaElement = fixture.nativeElement.querySelector('textarea');
      expect(document.activeElement).not.toBe(textarea);
      expect(textarea.selectionStart).toBe(textarea.selectionEnd);
      expect(textarea.style.height).toBe('72px');
    });

    it(`${name} removes its resize listeners on destroy`, async () => {
      const fixture = TestBed.createComponent(host);
      fixture.detectChanges();
      await fixture.whenStable();

      const textarea: HTMLTextAreaElement = fixture.nativeElement.querySelector('textarea');
      const remove = vi.spyOn(textarea, 'removeEventListener');
      fixture.destroy();

      expect(remove.mock.calls.map(([type]) => type).sort()).toEqual(['change', 'cut', 'drop', 'keydown', 'paste']);
    });
  }
});
