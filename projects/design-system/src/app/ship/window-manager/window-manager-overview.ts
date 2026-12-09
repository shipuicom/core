import { ChangeDetectionStrategy, Component } from '@angular/core';
import { Highlight } from '../../previewer/highlight/highlight';
import { Previewer } from '../../previewer/previewer';
import { PropertyViewer } from '../../property-viewer/property-viewer';
import { BasicWindowManager } from './examples/basic-window-manager/basic-window-manager';

@Component({
  selector: 'app-window-manager-overview',
  imports: [Previewer, Highlight, PropertyViewer, BasicWindowManager],
  templateUrl: './window-manager-overview.html',
  styleUrl: './window-manager-tab.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class WindowManagerOverview {
  markup = `<sh-window-manager>
  <ng-template shWindow="editor" windowTitle="Editor" windowIcon="code">…</ng-template>
  <ng-template shWindow="preview" windowTitle="Preview" windowIcon="browser">…</ng-template>
  <ng-template shWindow="terminal" windowTitle="Terminal" windowIcon="terminal-window">…</ng-template>
</sh-window-manager>`;

  controller = `import { createWindowLayout, ShipWindow, ShipWindowManager } from '@ship-ui/core/ship-window-manager';

@Component({
  imports: [ShipWindowManager, ShipWindow],
  template: \`
    <sh-window-manager [layout]="layout">
      <ng-template shWindow="editor" windowTitle="Editor">…</ng-template>
      <ng-template shWindow="terminal" windowTitle="Terminal">…</ng-template>
    </sh-window-manager>
  \`,
})
export class Ide {
  // Like createSortableManager(): the state lives in signals you own.
  layout = createWindowLayout({ storageKey: 'my-ide' });

  showTerminal() {
    this.layout.open('terminal', { to: 'editor', zone: 'bottom' });
  }

  popOut() {
    this.layout.float('editor', { x: 0.1, y: 0.1, w: 0.5, h: 0.6 });
  }
}`;
}
