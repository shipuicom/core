import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  contentChild,
  Directive,
  input,
  TemplateRef,
  viewChild,
  ViewEncapsulation,
} from '@angular/core';
import { ShipVirtualScrollDirective } from './ship-virtual-scroll-directive';

export interface ShipVirtualItemContext<T> {
  /** The item. */
  $implicit: T;
  /** The item's index in the full list. */
  index: number;
}

/**
 * Marks the row template of `sh-virtual-scroll`. The component stamps it once
 * per mounted item; give it a single root element so each row is one measurable box.
 *
 * ```html
 * <sh-virtual-scroll [items]="items()">
 *   <ng-template shVirtualItem let-item let-i="index">
 *     <div class="row">{{ i }}: {{ item.label }}</div>
 *   </ng-template>
 * </sh-virtual-scroll>
 * ```
 */
@Directive({
  selector: 'ng-template[shVirtualItem]',
})
export class ShipVirtualItem<T> {
  /** Optional: pass the list again to type `let-item` in the template. */
  shVirtualItem = input<readonly T[] | '' | undefined>();

  static ngTemplateContextGuard<T>(_dir: ShipVirtualItem<T>, ctx: unknown): ctx is ShipVirtualItemContext<T> {
    return true;
  }
}

/**
 * Drop-in virtualized list: owns the scroll viewport and mounts only the
 * items in view (plus `overscan` pixels each side) from the `shVirtualItem`
 * template. Built on `ShipVirtualScrollDirective` and `ShipVirtualWindow`.
 */
@Component({
  selector: 'sh-virtual-scroll',
  styleUrl: './ship-virtual-scroll.scss',
  encapsulation: ViewEncapsulation.None,
  imports: [NgTemplateOutlet, ShipVirtualScrollDirective],
  template: `
    <div class="viewport" tabindex="0" role="region" [attr.aria-label]="label()">
      <div
        class="items"
        [shVirtualScroll]="items().length"
        [virtualEstimate]="estimate()"
        [virtualOverscan]="overscan()">
        @if (itemTemplate(); as tpl) {
          @for (item of visibleItems(); track trackItem(start() + $index, item)) {
            <ng-container *ngTemplateOutlet="tpl; context: { $implicit: item, index: start() + $index }" />
          }
        }
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShipVirtualScroll<T = unknown> {
  /** The full list. Only the visible slice is rendered. */
  items = input.required<readonly T[]>();
  /** Pixel height assumed for a row until it has been measured. */
  estimate = input(36);
  /** Pixels of content kept mounted beyond each viewport edge. */
  overscan = input(200);
  /** Identity of a row across scrolls and list changes. Defaults to the item itself. */
  trackBy = input<(index: number, item: T) => unknown>((_, item) => item);
  /** Accessible name of the scroll region. */
  label = input('Virtualized list');

  protected itemTemplate = contentChild(ShipVirtualItem, { read: TemplateRef });
  private readonly vs = viewChild(ShipVirtualScrollDirective);

  /** First mounted index. */
  readonly start = computed(() => this.vs()?.start() ?? 0);
  /** Exclusive end of the mounted range. */
  readonly end = computed(() => this.vs()?.end() ?? 0);

  protected visibleItems = computed(() => this.items().slice(this.start(), this.end()));

  protected trackItem(index: number, item: T): unknown {
    return this.trackBy()(index, item);
  }

  /** Scroll so the item at `index` sits at the top of the viewport. */
  scrollToIndex(index: number): void {
    this.vs()?.scrollToIndex(index);
  }

  /** Recompute the window now (e.g. after resizing rows imperatively). */
  refresh(): void {
    this.vs()?.refresh();
  }
}
