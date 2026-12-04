import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipAlert } from '@ship-ui/core/ship-alert';
import { ShipButton } from '@ship-ui/core/ship-button';

@Component({
  selector: 'app-trial-alert',
  imports: [ShipAlert, ShipButton],
  templateUrl: './trial-alert.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TrialAlert {
  daysLeft = signal(3);
}
