import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ShipRangeSlider } from '@ship-ui/core/ship-range-slider';

@Component({
  selector: 'app-volume-slider',
  imports: [FormsModule, ShipRangeSlider],
  templateUrl: './volume-slider.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VolumeSlider {
  volume = signal(50);
}
