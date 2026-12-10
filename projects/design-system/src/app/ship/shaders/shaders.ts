import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ShipTabs } from '@ship-ui/core/ship-tabs';

@Component({
  selector: 'app-shaders',
  imports: [ShipTabs, RouterLink, RouterLinkActive, RouterOutlet],
  templateUrl: './shaders.html',
  styleUrl: './shaders.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class Shaders {}
