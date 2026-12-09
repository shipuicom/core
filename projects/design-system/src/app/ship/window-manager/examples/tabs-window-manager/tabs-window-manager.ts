import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipWindow, ShipWindowManager } from '@ship-ui/core/ship-window-manager';

@Component({
  selector: 'app-tabs-window-manager',
  imports: [ShipWindowManager, ShipWindow, ShipIcon],
  templateUrl: './tabs-window-manager.html',
  styleUrl: './tabs-window-manager.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TabsWindowManager {}
