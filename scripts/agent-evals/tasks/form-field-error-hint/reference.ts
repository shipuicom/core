import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ShipFormField } from '@ship-ui/core/ship-form-field';

@Component({
  selector: 'app-bio-field',
  imports: [FormsModule, ShipFormField],
  templateUrl: './bio-field.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BioField {
  bio = signal('');
}
