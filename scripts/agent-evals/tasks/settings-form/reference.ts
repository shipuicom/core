import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ShipSelect } from '@ship-ui/core/ship-select';
import { ShipToggle } from '@ship-ui/core/ship-toggle';
import { ShipButton } from '@ship-ui/core/ship-button';

@Component({
  selector: 'app-settings-form',
  imports: [FormsModule, ShipSelect, ShipToggle, ShipButton],
  templateUrl: './settings-form.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsForm {
  languages = [
    { value: 'en', label: 'English' },
    { value: 'da', label: 'Danish' },
    { value: 'de', label: 'German' },
  ];
  language = signal('en');
  emailNotifications = signal(true);

  save(event: Event) {
    event.preventDefault();
  }
}
