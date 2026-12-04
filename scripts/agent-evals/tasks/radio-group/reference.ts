import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipRadio } from '@ship-ui/core/ship-radio';

@Component({
  selector: 'app-plan-picker',
  imports: [ShipRadio],
  templateUrl: './plan-picker.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlanPicker {
  plans = ['Free', 'Pro', 'Team'];
  selected = signal('Free');
}
