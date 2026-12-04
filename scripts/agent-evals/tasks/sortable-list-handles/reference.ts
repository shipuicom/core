import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipList } from '@ship-ui/core/ship-list';
import { ShipSortable } from '@ship-ui/core/ship-sortable';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { createSortableManager } from '@ship-ui/core/ship-sortable';

@Component({
  selector: 'app-task-list',
  imports: [ShipList, ShipSortable, ShipIcon],
  templateUrl: './task-list.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TaskList {
  tasks = signal(['Write docs', 'Fix bug', 'Ship release']);
  manager = createSortableManager({ items: this.tasks });
}
