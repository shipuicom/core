import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipButtonGroup } from '@ship-ui/core/ship-button-group';

@Component({
  selector: 'app-view-switch',
  imports: [ShipButtonGroup],
  templateUrl: './view-switch.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ViewSwitch {
  view = signal('week');
}
