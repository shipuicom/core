import { ChangeDetectionStrategy, Component } from '@angular/core';
import { Previewer } from '../../previewer/previewer';
import { ControlledWindowManager } from './examples/controlled-window-manager/controlled-window-manager';
import { FloatingWindowManager } from './examples/floating-window-manager/floating-window-manager';
import { GridMoveWindowManager } from './examples/grid-move-window-manager/grid-move-window-manager';
import { GridWindowManager } from './examples/grid-window-manager/grid-window-manager';
import { ModesWindowManager } from './examples/modes-window-manager/modes-window-manager';
import { TabsWindowManager } from './examples/tabs-window-manager/tabs-window-manager';

@Component({
  selector: 'app-window-manager-examples',
  imports: [
    Previewer,
    ModesWindowManager,
    FloatingWindowManager,
    ControlledWindowManager,
    TabsWindowManager,
    GridWindowManager,
    GridMoveWindowManager,
  ],
  templateUrl: './window-manager-examples.html',
  styleUrl: './window-manager-tab.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class WindowManagerExamples {}
