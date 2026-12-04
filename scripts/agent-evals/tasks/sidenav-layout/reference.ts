import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipSidenav } from '@ship-ui/core/ship-sidenav';
import { ShipList } from '@ship-ui/core/ship-list';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipButton } from '@ship-ui/core/ship-button';

@Component({
  selector: 'app-shell',
  imports: [ShipSidenav, ShipList, ShipIcon, ShipButton],
  templateUrl: './shell.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppShell {
  isOpen = signal(true);
}
