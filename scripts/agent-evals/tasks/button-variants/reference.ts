import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipButton } from '@ship-ui/core/ship-button';

@Component({
  selector: 'app-form-footer',
  imports: [ShipButton],
  templateUrl: './form-footer.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FormFooter {
  saving = signal(false);
}
