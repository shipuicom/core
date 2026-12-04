import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import { ShipButtonGroup } from '@ship-ui/core/ship-button-group';
import { ShipIcon } from '@ship-ui/core/ship-icon';

@Component({
  selector: 'app-action-button-group',
  imports: [ShipButtonGroup, ShipIcon],
  templateUrl: './action-button-group.html',
  styleUrl: './action-button-group.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ActionButtonGroup {
  small = input<boolean>(false);
  lastAction = signal<string>('None');
}
