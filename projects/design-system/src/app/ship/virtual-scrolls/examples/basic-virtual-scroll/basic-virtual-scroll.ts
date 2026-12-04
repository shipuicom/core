import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipVirtualItem, ShipVirtualScroll } from '@ship-ui/core/ship-virtual-scroll';

@Component({
  selector: 'app-basic-virtual-scroll',
  imports: [ShipVirtualScroll, ShipVirtualItem],
  templateUrl: './basic-virtual-scroll.html',
  styleUrl: './basic-virtual-scroll.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BasicVirtualScroll {
  items = signal<string[]>(Array.from({ length: 1000 }, (_, i) => 'Item ' + i));
}
