import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipTooltip } from '@ship-ui/core/ship-tooltip';
import { ShipIcon } from '@ship-ui/core/ship-icon';

@Component({
  selector: 'app-download-button',
  imports: [ShipButton, ShipTooltip, ShipIcon],
  templateUrl: './download-button.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DownloadButton {
  busy = signal(false);
}
