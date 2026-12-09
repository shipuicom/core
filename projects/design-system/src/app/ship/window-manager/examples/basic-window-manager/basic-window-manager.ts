import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ShipWindow, ShipWindowManager } from '@ship-ui/core/ship-window-manager';

@Component({
  selector: 'app-basic-window-manager',
  imports: [ShipWindowManager, ShipWindow],
  templateUrl: './basic-window-manager.html',
  styleUrl: './basic-window-manager.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BasicWindowManager {}
