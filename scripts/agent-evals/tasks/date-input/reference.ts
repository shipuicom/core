import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ShipDatepickerInput } from '@ship-ui/core/ship-datepicker';

@Component({
  selector: 'app-due-date',
  imports: [FormsModule, ShipDatepickerInput],
  templateUrl: './due-date.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DueDate {
  dueDate = signal<Date | null>(null);
}
