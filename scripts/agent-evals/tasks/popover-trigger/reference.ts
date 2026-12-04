import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipPopover } from '@ship-ui/core/ship-popover';
import { ShipToggle } from '@ship-ui/core/ship-toggle';
import { ShipButton } from '@ship-ui/core/ship-button';

@Component({
  selector: 'app-filters-popover',
  imports: [ShipPopover, ShipToggle, ShipButton],
  templateUrl: './filters-popover.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FiltersPopover {
  onlyActive = signal(false);
}
