import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { createWindowLayout, ShipWindow, ShipWindowManager } from '@ship-ui/core/ship-window-manager';

@Component({
  selector: 'app-floating-window-manager',
  imports: [ShipWindowManager, ShipWindow, ShipIcon],
  templateUrl: './floating-window-manager.html',
  styleUrl: './floating-window-manager.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FloatingWindowManager {
  layout = createWindowLayout({
    initial: {
      root: {
        type: 'row',
        id: 'main',
        sizes: [0.25, 0.75],
        children: [
          { type: 'stack', id: 'side', windows: ['files'], active: 'files' },
          { type: 'stack', id: 'center', windows: ['editor', 'preview', 'terminal'], active: 'editor' },
        ],
      },
      floating: [
        {
          stack: { type: 'stack', id: 'float', windows: ['inspector'], active: 'inspector' },
          x: 0.52,
          y: 0.3,
          w: 0.42,
          h: 0.5,
          z: 1,
        },
      ],
    },
  });
}
