import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipMenu } from '@ship-ui/core/ship-menu';
import { ShipButton } from '@ship-ui/core/ship-button';

@Component({
  selector: 'app-actions-menu',
  imports: [ShipMenu, ShipButton],
  templateUrl: './actions-menu.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ActionsMenu {
  last = signal('');

  run(action: string) {
    this.last.set(action);
  }
}
