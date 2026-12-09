import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipWindow, ShipWindowManager } from '@ship-ui/core/ship-window-manager';

@Component({
  selector: 'app-grid-move-window-manager',
  imports: [ShipWindowManager, ShipWindow, ShipIcon],
  templateUrl: './grid-move-window-manager.html',
  styleUrl: './grid-move-window-manager.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GridMoveWindowManager {}
