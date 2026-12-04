import { afterNextRender, booleanAttribute, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, input, ViewEncapsulation } from '@angular/core';
import { shipComponentClasses, generateUniqueId } from '@ship-ui/core';
import { ShipColor, ShipFormFieldVariant, ShipSize } from '@ship-ui/core';

@Component({
  selector: 'sh-form-field',
  styleUrl: './ship-form-field.scss',
  encapsulation: ViewEncapsulation.None,
  imports: [],
  template: `
    <ng-content select="label"></ng-content>

    <div class="input-wrap">
      <div class="prefix">
        <ng-content select="[boxPrefix]"></ng-content>
        <ng-content select="[prefix]"></ng-content>
        <ng-content select="[textPrefix]"></ng-content>
      </div>

      <ng-content select="input"></ng-content>
      <ng-content select="textarea"></ng-content>

      <div class="suffix">
        <ng-content select="[textSuffix]"></ng-content>
        <ng-content select="[suffix]"></ng-content>
        <ng-content select="[boxSuffix]"></ng-content>
      </div>
    </div>

    <div class="helpers">
      <div class="error-wrap">
        <ng-content select="[error]"></ng-content>
      </div>

      <div class="hint">
        <ng-content select="[hint]"></ng-content>
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class]': 'hostClasses()',
    '(click)': 'onClick()',
  },
})
export class ShipFormField {
  #selfRef = inject(ElementRef);
  #destroyRef = inject(DestroyRef);

  /** Color theme applied to the field. */
  color = input<ShipColor | null>(null);
  /** Visual variant of the form field. */
  variant = input<ShipFormFieldVariant | null>(null);
  /** Size of the form field. */
  size = input<ShipSize | null>(null);
  /** Renders the field in a read-only state. */
  readonly = input(false, { transform: booleanAttribute });

  hostClasses = shipComponentClasses('formField', {
    color: this.color,
    variant: this.variant,
    size: this.size,
    readonly: this.readonly,
  });

  onClick() {
    if (this.#selfRef.nativeElement.querySelector('input')) {
      this.#selfRef.nativeElement.querySelector('input').focus();
    }

    if (this.#selfRef.nativeElement.querySelector('textarea')) {
      this.#selfRef.nativeElement.querySelector('textarea').focus();
    }
  }

  constructor() {
    afterNextRender(() => {
      const el = this.#selfRef.nativeElement;
      const inputEl = el.querySelector('input') || el.querySelector('textarea');
      const labelEl = el.querySelector('label');
      const errorEl = el.querySelector('[error]');
      const hintEl = el.querySelector('[hint]');

      if (inputEl) {
        if (!inputEl.id) {
          inputEl.id = `sh-input-${generateUniqueId()}`;
        }

        if (labelEl && !labelEl.getAttribute('for')) {
          labelEl.setAttribute('for', inputEl.id);
        }

        const describedBy: string[] = [];
        if (errorEl) {
          if (!errorEl.id) errorEl.id = `sh-error-${generateUniqueId()}`;
          describedBy.push(errorEl.id);
        }
        if (hintEl) {
          if (!hintEl.id) hintEl.id = `sh-hint-${generateUniqueId()}`;
          describedBy.push(hintEl.id);
        }

        if (describedBy.length > 0 && !inputEl.hasAttribute('aria-describedby')) {
          inputEl.setAttribute('aria-describedby', describedBy.join(' '));
        }
      }

      const supportFieldSizing = typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content');
      const text = this.#selfRef.nativeElement.querySelector('textarea');

      if (!supportFieldSizing && text !== null) {
        const resize = () => {
          text.style.height = 'auto';
          text.style.height = text.scrollHeight + 'px';
        };

        /* 0-timeout to get the already changed text */
        const delayedResize = () => setTimeout(resize, 0);
        const delayedEvents = ['cut', 'paste', 'drop', 'keydown'];

        text.addEventListener('change', resize);
        delayedEvents.forEach((e) => text.addEventListener(e, delayedResize));

        this.#destroyRef.onDestroy(() => {
          text.removeEventListener('change', resize);
          delayedEvents.forEach((e) => text.removeEventListener(e, delayedResize));
        });

        resize();
      }
    });
  }
}
