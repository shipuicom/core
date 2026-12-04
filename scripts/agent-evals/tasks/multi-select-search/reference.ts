import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ShipSelect } from '@ship-ui/core/ship-select';

@Component({
  selector: 'app-tag-select',
  imports: [FormsModule, ShipSelect],
  templateUrl: './tag-select.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TagSelect {
  tags = [
    { value: 'bug', label: 'Bug' },
    { value: 'feature', label: 'Feature' },
    { value: 'docs', label: 'Docs' },
  ];
  selected = signal<string[]>([]);
}
