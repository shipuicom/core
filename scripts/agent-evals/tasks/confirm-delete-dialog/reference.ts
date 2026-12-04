import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipDialog } from '@ship-ui/core/ship-dialog';
import { ShipButton } from '@ship-ui/core/ship-button';

@Component({
  selector: 'app-delete-project',
  imports: [ShipDialog, ShipButton],
  templateUrl: './delete-project.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DeleteProject {
  isOpen = signal(false);

  delete() {
    this.isOpen.set(false);
  }
}
