import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ShipTable, ShipSort } from '@ship-ui/core/ship-table';

@Component({
  selector: 'app-users-table',
  imports: [ShipTable, ShipSort],
  templateUrl: './users-table.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UsersTable {
  columns = ['name', 'email', 'role'];
  sortBy = signal('name');
  users = signal([
    { name: 'Ada', email: 'ada@example.com', role: 'Admin' },
    { name: 'Linus', email: 'linus@example.com', role: 'Editor' },
  ]);
}
