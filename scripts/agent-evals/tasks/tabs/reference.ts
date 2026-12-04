import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipTabs } from '@ship-ui/core/ship-tabs';

@Component({
  selector: 'app-project-tabs',
  imports: [ShipTabs],
  templateUrl: './project-tabs.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectTabs {
  tab = signal('overview');
}
