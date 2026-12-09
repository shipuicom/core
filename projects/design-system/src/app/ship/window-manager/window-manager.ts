import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ShipTabs } from '@ship-ui/core/ship-tabs';

@Component({
  selector: 'app-window-manager',
  imports: [ShipTabs, RouterLink, RouterLinkActive, RouterOutlet],
  templateUrl: './window-manager.html',
  styleUrl: './window-manager.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class WindowManager {}
