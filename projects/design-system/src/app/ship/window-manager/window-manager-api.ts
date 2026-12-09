import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ApiReference } from '../../api-reference/api-reference';
import { Highlight } from '../../previewer/highlight/highlight';
import { PropertyViewer } from '../../property-viewer/property-viewer';

@Component({
  selector: 'app-window-manager-api',
  imports: [ApiReference, PropertyViewer, Highlight],
  templateUrl: './window-manager-api.html',
  styleUrl: './window-manager-tab.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class WindowManagerApi {
  methods = `const layout = createWindowLayout({
  initial,          // a saved layout (toJSON()) to start from
  storageKey,       // persist to localStorage under this key
  onBeforeClose,    // (id) => boolean | Promise<boolean> | Observable<boolean>
});

// signals
layout.state();          // ShipWindowLayoutState: { root, floating, closed, focused, maximized }
layout.openWindows();    // ['files', 'editor', …]
layout.focused();  layout.maximized();  layout.floating();  layout.closed();

// commands
layout.open('terminal');                                   // beside the focused window
layout.open('terminal', { to: 'editor', zone: 'bottom' }); // split the editor's region
layout.open('terminal', { zone: 'left' });                 // dock against the manager's left edge
layout.move('preview', { to: 'editor', index: 0 });        // join the editor's tabs, first
layout.close('terminal');                                  // Promise<boolean>, asks onBeforeClose
layout.toggle('terminal');
layout.focus('editor');
layout.float('preview', { x: 0.5, y: 0.1, w: 0.4, h: 0.5 }); // fractions of the manager
layout.dock('preview');                                    // back where it was undocked from
layout.toggleFloat('preview');
layout.dockToEdge('files', 'left');
layout.swap('editor', 'preview');
layout.maximize('editor');  layout.toggleMaximize('editor');  layout.maximize(null);
layout.reset();
layout.toJSON();`;
}
