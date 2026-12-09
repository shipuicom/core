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
  <sh-window id="editor">
    <ng-container tab><sh-icon>code</sh-icon> Editor</ng-container>
    <app-editor />
  </sh-window>

  <sh-window id="preview">
    <div tab><sh-icon>eye</sh-icon> Preview</div>
    <app-preview />
  </sh-window>

  <!-- No tab content: the tab shows the label (or the id). -->
  <sh-window id="terminal" label="Terminal">…</sh-window>

  <!-- Shown when every window is closed. -->
  <div empty>Nothing open</div>
</sh-window-manager>`;

  controller = `import { createWindowLayout, ShipWindow, ShipWindowManager } from '@ship-ui/core/ship-window-manager';

@Component({
  imports: [ShipWindowManager, ShipWindow],
  template: \`
    <sh-window-manager [layout]="layout">
      <sh-window id="editor" label="Editor">…</sh-window>

      <sh-window id="terminal" label="Terminal">…</sh-window>

      <div empty>Nothing open</div>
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
