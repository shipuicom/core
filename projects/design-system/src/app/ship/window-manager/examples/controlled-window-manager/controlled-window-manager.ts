import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { createWindowLayout, ShipWindow, ShipWindowManager } from '@ship-ui/core/ship-window-manager';

@Component({
  selector: 'app-controlled-window-manager',
  imports: [ShipWindowManager, ShipWindow, ShipButton, ShipIcon],
  templateUrl: './controlled-window-manager.html',
  styleUrl: './controlled-window-manager.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ControlledWindowManager {
  // Remembers the arrangement across reloads; leave out `storageKey` to keep it in memory only.
  layout = createWindowLayout({ storageKey: 'ship-docs-window-layout' });
  lastClosed = signal<string | null>(null);
}
