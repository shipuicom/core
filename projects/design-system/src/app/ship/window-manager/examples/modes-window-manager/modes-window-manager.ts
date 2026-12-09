import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipButtonGroup } from '@ship-ui/core/ship-button-group';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipWindow, ShipWindowManager, ShipWindowMode } from '@ship-ui/core/ship-window-manager';

@Component({
  selector: 'app-modes-window-manager',
  imports: [ShipWindowManager, ShipWindow, ShipIcon, ShipButtonGroup],
  templateUrl: './modes-window-manager.html',
  styleUrl: './modes-window-manager.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ModesWindowManager {
  mode = signal<ShipWindowMode>('dock');
}
