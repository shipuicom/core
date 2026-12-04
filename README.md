# ⛵ Ship UI

A modern signal based and zoneless compatable UI library for Angular visit our website [shipui.com](https://shipui.com) for more info.

Docs can be found at [docs.shipui.com](https://docs.shipui.com)

## Base setup

To start using ShipUI make sure you're using angular 19 or newer.

### Install

```sh
npm i -S @ship-ui/core
```

### Add styles inside your src/styles.scss

```scss
@use '@ship-ui/core/styles';
```

#### Layer, colours and palettes

Every ShipUI rule (the global stylesheet and each component's own styles) sits in one cascade layer, `ship`. Any CSS
your app writes outside a layer wins over it whatever the specificity, so `sh-toggle { --toggle-bg: red }` or
`.my-card { padding: 0 }` override ShipUI without `!important` or deeper selectors.

A component carries its own variant x colour styles and loads them with the component, so the global stylesheet stays
small (about 22 kB) and does not grow with components you never use. Colour classes (`.primary`, `.error`, ...) point
the `--c-*` tokens at a palette, and every component reads those tokens, so a palette you add is a colour class on
every component:

```scss
@use '@ship-ui/core/styles' with (
  $shipPalettes: (brand: (200, 80%, 45%)),      // --brand-1..12, --brand-g2/g3/c8 and a .brand colour class
  $shipColors: (primary, error, brand),         // colour classes to emit (default: every palette)
  $shipVariants: (simple, flat),                // sheet variants to emit (default: simple outlined flat raised)
  $shipPaletteSteps: (1, 2, 3, 4, 8, 9)         // emit only these palette steps
);
```

`<sh-chip class="brand">` then works like `primary`. Your own CSS can read the current colour the same way:
`.my-badge { background: var(--c-8, var(--base-8)); }` is the colour class's step 8, or the grey base without one.

The font is one custom property, `--font-family` (`'Inter Tight', sans-serif`), read by every text token. Density is two custom properties: `--pad-y` and `--pad-x` (defaults 8px / 12px). Every component's padding is a tier of
that pair (`--pad-y-1` … `--pad-y-8`, `--pad-x-1` … `--pad-x-8`) read through its own `--<component>-py` /
`--<component>-px` tokens, so `:root { --pad-y: 6px; --pad-x: 10px; }` tightens the whole app and
`sh-card { --card-px: var(--pad-x-6); }` one component.

A palette is either the `(hue, saturation, lightness)` of its step 8 (optionally a fourth distribution exponent) or a
full map of `step: (light, dark)` pairs; the built-in `primary accent warn error success` are hand-tuned maps you
can override by name.

#### Generating the `with` block

The docs config editor exports the colours and variants you keep as `ship-config.json` (or a bare
`ship-styles.json`). The `ship-styles` CLI turns it into the `@use` block, so the selection lives in one JSON file:

```bash
npx ship-styles                                            # ./ship-config.json → ./src/_ship-styles.scss
npx ship-styles --in ship-styles.json --out src/styles/_ship.scss
npx ship-styles --stdout                                   # print instead of writing
```

Then make `@use 'ship-styles';` the first line of `styles.scss`, in place of `@use '@ship-ui/core/styles'`.

### Inside your angular.json file

you need to add the ship assets to your assets array this is to add the ship default font

```json
"assets": [
  "src/assets",
  {
    "glob": "**/*",
    "input": "./node_modules/@ship-ui/core/assets",
    "output": "./ship-ui-assets/"
  }
]
```

### Setup Icons

Ship comes with a custom CLI for subsetting and auto generating an icon font currently we support Phospher icons

```html
<!-- Add to the head of your index.html -->
<link rel="stylesheet" href="/ship.css" />
```

### Add following scripts to your package.json scripts

One are for generating the icon font once, the other has a watch feature.

```json
"scripts": {
  ..
  "gen:font": "ship-fg --src='./src' --out='./src/assets' --rootPath='./'",
  "watch:font": "ship-fg --src='./src' --out='./src/assets' --rootPath='./' --watch",
  ..
}
```

### Now update your current start and build scripts

You now wanna add when to build the font and when to watch so it works well together with your start and build, **remember** to add the `npm run gen:font` to all your build scripts

```json
"scripts": {
  ..
  "start": "npm run watch:font & ng serve",
  "build": "npm run gen:font & ng build",
  ..
}
```

## Upgrading

`ship-migrate` applies a release's renames (element tags, CSS custom properties, colour classes, removed inputs,
Sass flags) to your templates and styles, and lists what it cannot decide with file and line:

```bash
npx ship-migrate --dry-run          # show what would change under ./src
npx ship-migrate                    # rewrite ./src in place
npx ship-migrate projects/app/src   # another folder
npx ship-migrate --help
```

The changes to make by hand are in `node_modules/@ship-ui/core/MIGRATION.md`. One behaviour change worth knowing
in 0.26: `sh-code` now updates `value` and its form control once typing pauses, on blur and on `flushValue()`,
instead of on every keystroke (serializing a large document is the expensive part). Set `valueSync="immediate"` for
the old behaviour, or `valueSync="blur"` to update only on blur.

## AI & Developer Experience

ShipUI comes with built-in tools to enhance your development workflow through AI and IDE integrations.

### Set up AI agents

One command registers the ShipUI MCP server for Claude Code, Cursor and VS Code, and writes short ShipUI rules to `AGENTS.md`, `CLAUDE.md` and a Cursor rule. Existing files are merged; running it again only updates the ShipUI parts.

```sh
npx -y -p @ship-ui/core ship-ai init
npx -y -p @ship-ui/core ship-ai init --only claude,cursor --dry-run
```

### Model Context Protocol (MCP)

The MCP server gives AI agents every component with its import, inputs, outputs, slots, CSS variables and docs examples. Its tools: `search_components` (understands synonyms and typos), `list_components`, `get_component_details`, `get_component_examples`, `validate_template`, `search_css_variables`, `get_ship_config`, `get_migration_guide`, `get_setup_instructions`, `get_design_tokens`, `get_css_variable_abbreviations`, `search_icons` (real Phosphor names and `<sh-icon>` markup, found by name, alias or what the icon does) and `get_icon_guide`.

To add it by hand, the command is `npx -y -p @ship-ui/core ship-mcp`:

- **Claude Code**: `claude mcp add ship-ui -- npx -y -p @ship-ui/core ship-mcp`
- **Cursor**: **Settings** > **Models** > **MCP** > **+ Add new MCP server**, type `command`, command `npx -y -p @ship-ui/core ship-mcp`.
- **VS Code** (`.vscode/mcp.json`):
  ```json
  {
    "servers": {
      "ship-ui": { "type": "stdio", "command": "npx", "args": ["-y", "-p", "@ship-ui/core", "ship-mcp"] }
    }
  }
  ```
- **Claude Desktop, Antigravity and other clients** (`mcpServers`):
  ```json
  "mcpServers": {
    "ship-ui": {
      "command": "npx",
      "args": ["-y", "-p", "@ship-ui/core", "ship-mcp"]
    }
  }
  ```

`ship-mcp --http --port 3333` serves the same server over Streamable HTTP (`POST /mcp`, `GET /health`), so it can be hosted and added by URL, e.g. `claude mcp add --transport http ship-ui https://<your-host>/mcp`. `Dockerfile.mcp` builds a container for it. See [docs/hosted-mcp.md](docs/hosted-mcp.md).

### llms.txt

For AI tools without MCP, the docs site serves [docs.shipui.com/llms.txt](https://docs.shipui.com/llms.txt), an index of every guide and component page in the [llms.txt](https://llmstxt.org) format, and [docs.shipui.com/llms-full.txt](https://docs.shipui.com/llms-full.txt) with every component's import, selector, inputs, outputs, slots, CSS variables and an example in one file. Both are generated from the same data as the MCP server.

### Checking templates

`validate_template` (MCP) and `ship-lint` (CLI) check Angular templates for unknown `sh-*` elements and `sh*` directives, unknown or removed inputs, values outside an input's options, missing required inputs, two-way bindings on non-model inputs, and ShipUI classes missing from `imports`. They also warn about `<sh-icon>` names Phosphor doesn't have. `ship-lint` exits with 1 on errors, so it can run in CI:

```sh
npx ship-lint src
```

### VS Code Snippets

The library includes high-quality TextMate snippets for all components, including "full" versions with choices for colors, variants, and sizes.

To use them in VS Code, you can add a link to the snippets file in your `.vscode/settings.json` or copy the content to your project's snippets. The file is located at:
`./node_modules/@ship-ui/core/snippets/ship-ui.code-snippets`

## Keyboard Accessibility (A11y)

ShipUI includes a robust global keybindings service `ShipA11yKeybindingsService` that manages default keyboard shortcuts for all interactive components (such as selects, datepickers, menus, tabs, and dialogs) with `ctrlOrCmd` resolving per OS and macOS-style shortcut formatting.

### Default Keybinding Actions

- **Datepicker**: Prev/Next Month (`PageUp` / `PageDown`), Prev/Next Year (`Shift+PageUp` / `Shift+PageDown`), Start/End Month (`Home` / `End`), Move focus (`ArrowRight, d`, `ArrowLeft, a`, `ArrowDown, s`, `ArrowUp, w`).
- **Selection Groups (Tabs, Steppers, Button Groups)**: Navigate (`ArrowRight, ArrowDown, d, s`, `ArrowLeft, ArrowUp, a, w`), Select (`Enter, space`).
- **Select**: Navigate (`ArrowDown, s`, `ArrowUp, w`), Select (`Enter, space`), Close (`Escape`).
- **Menu**: Navigate (`ArrowDown, s`, `ArrowUp, w`), Submenus (`ArrowRight, d`, `ArrowLeft, a`), Select (`Enter, space`).
- **Spotlight**: Navigate (`ArrowDown, s`, `ArrowUp, w`), Open spotlight (`ctrlOrCmd+k`).
- **Dialogs & Popovers**: Close (`Escape`).
- **Form Controls (Checkbox, Toggle, Radio)**: Toggle/Select (`Enter, space`).
- **Table**: Sort column (`Enter, space`).
- **Blueprint**: Cancel connection drag (`Escape`).
- **Editor Toolbar**: Navigate items (`ArrowRight, ArrowDown`, `ArrowLeft, ArrowUp`), Jump (`Home`, `End`).

### Overriding Keybindings Globally

You can customize or override any of these keybindings globally in your application using the `SHIP_A11Y_KEYBINDINGS_OVERRIDE` token in your app configuration:

```typescript
import { ApplicationConfig } from '@angular/core';
import { SHIP_A11Y_KEYBINDINGS_OVERRIDE } from '@ship-ui/core/ship-a11y-keybindings';

export const appConfig: ApplicationConfig = {
  providers: [
    {
      provide: SHIP_A11Y_KEYBINDINGS_OVERRIDE,
      useValue: {
        // Change spotlight search shortcut to cmd+p / ctrl+p
        'spotlight.open': 'ctrlOrCmd+p',
        // Change datepicker controls to custom mappings
        'datepicker.day-next': 'ArrowRight, l',
        'datepicker.day-prev': 'ArrowLeft, h',
      },
    },
  ],
};
```

### Keybinding Syntax

- Support multiple key combinations using comma-separated notation (e.g. `'ArrowRight, d'`).
- Modifier combinations are specified with `+`, such as `'ctrl+shift+k'`.
- Use `ctrlOrCmd` to automatically bind to `Command` on macOS and `Control` on Windows/Linux/ChromeOS.
- Standard keys like `Enter`, `space` (all lowercase), `Escape`, `ArrowUp`, `PageUp`, etc. are fully supported.
- If a component needs keybinding checking manually, inject `ShipA11yKeybindingsService` and check `this.keybindings.matches(event, 'action.name')`.

## Follow our progress

We have a [todos](documents/todos.md) file where we try keep track of features/bugs/blockers currently in pipeline etc

## Notes

- <strike>There was raised thoughts on separating out the icon utility the decision are for now not to since this package are depended on those icons for now, we can open up a new debate about it if some comes with a solid argument for it</strike>
- <strike>For safari `<18` the selects does not support using options so you must use `<sh-option>` instead of `<option>` (this is fixed in the next select version currently suffixed with `-new`)</strike> (We circumvent this by using a templates instead of options)

## Contributors

### Creators

- [Simon - development](https://github.com/sp90)
- [Morten - design](https://x.com/mortenpx)

### Sponsors

- [Duplicati](https://duplicati.com)

## License

MIT
