import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipFormField } from '@ship-ui/core/ship-form-field';
import { ShipIcon } from '@ship-ui/core/ship-icon';

@Component({
  selector: 'app-email-field',
  imports: [ShipFormField, ShipIcon],
  templateUrl: './email-field.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EmailField {
  email = signal('');
}
