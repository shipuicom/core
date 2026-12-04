import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipLayoutEmptyState } from '@ship-ui/core/ship-layout';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipButton } from '@ship-ui/core/ship-button';

@Component({
  selector: 'app-projects-empty',
  imports: [ShipLayoutEmptyState, ShipIcon, ShipButton],
  templateUrl: './projects-empty.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectsEmpty {
  count = signal(0);
}
