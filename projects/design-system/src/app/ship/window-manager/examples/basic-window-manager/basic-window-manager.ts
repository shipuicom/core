import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipWindow, ShipWindowManager } from '@ship-ui/core/ship-window-manager';

@Component({
  selector: 'app-basic-window-manager',
  imports: [ShipWindowManager, ShipWindow, ShipIcon],
  templateUrl: './basic-window-manager.html',
  styleUrl: './basic-window-manager.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BasicWindowManager {}
