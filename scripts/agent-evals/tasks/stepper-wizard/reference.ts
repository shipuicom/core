import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipStepper } from '@ship-ui/core/ship-stepper';

@Component({
  selector: 'app-signup-wizard',
  imports: [ShipStepper],
  templateUrl: './signup-wizard.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SignupWizard {
  step = signal('account');
}
