# Changelog

## Unreleased

### Added

- `@ship-ui/core/ship-shader`: animated WebGL backgrounds with content on top, one component per preset:
  `sh-shader-mesh`, `sh-shader-aurora`, `sh-shader-waves`, `sh-shader-dots`, `sh-shader-glow` and `sh-shader-lines`,
  so an app only bundles the presets it imports. Colours and motion come from `--shader-*` custom properties that
  default to the palette; `interactive` follows the pointer. `ShipShaderInputs` resolves the variables, size, pointer
  and visibility into signals for each instance. No dependencies (WebGL 1); renders at reduced resolution, stops off
  screen and in hidden tabs, paints one still frame under `prefers-reduced-motion` and falls back to a CSS gradient
  without WebGL. Docs at `/shaders`.
- `ship-ai init`: registers the MCP server for Claude Code, Cursor and VS Code and writes ShipUI rules to
  `AGENTS.md`, `CLAUDE.md` and a Cursor rule (merged, re-runnable).
- MCP `validate_template` and the `ship-lint` CLI: check templates for unknown `sh-*` elements and `sh*` directives,
  unknown or removed inputs, invalid option values, missing required inputs, two-way bindings on non-model inputs and
  missing imports.
- MCP `get_component_details` lists a component's slots (`<ng-content select>`) and the marker attributes it looks for
  on its children (e.g. `sort-handle`). Every MCP tool is annotated read-only.
- MCP `search_icons`: finds Phosphor icon names for `<sh-icon>` by name, alias or common UI word (delete → `trash`,
  settings → `gear`), with typos, and returns the exact markup in the requested weight. `get_icon_guide` now
  describes `<sh-icon>` (it described `<i class="ph">`) and points at it, as do the `ship-ai init` rules.
- `validate_template` and `ship-lint` warn about static `<sh-icon>` names Phosphor doesn't have, which ship-fg leaves
  out of the font.
- `ship-mcp --http [--port 3333] [--host 0.0.0.0]`: the MCP server over stateless Streamable HTTP (`POST /mcp`,
  `GET /health`, CORS, body and per-IP rate limits) for hosting it as a remote server; stdio stays the default.
  `Dockerfile.mcp` builds a container for it (see `docs/hosted-mcp.md`).

### Changed

- `@modelcontextprotocol/sdk` is no longer a peer dependency. `ship-mcp` already bundles it, so apps no longer install
  the SDK (and express, hono and the rest) just by depending on `@ship-ui/core`.

### Fixed

- `[shTooltip]` is keyboard and screen-reader accessible: opens on `:focus-visible` focus, closes on blur and Escape
  (Escape still propagates), and the wrapper (`role="tooltip"`, stable id) is linked via `aria-describedby` while open.
  Consumer `aria-describedby` ids are preserved; no description is added when the tooltip already is the host's label.
- `sh-button-group`: plain action buttons (no `value`, not a link) are normal Tab stops again and are no longer
  announced as toggles: the group no longer stamps `aria-pressed`, `tabindex="-1"` or arrow-key handling on them, and a
  consumer's own `aria-pressed` is kept. Valued buttons still rove with a single tab stop, also in mixed groups.
- Boolean inputs accept a bare attribute (`<sh-file-upload multiple>`, `<sh-video loop>`) instead of reading `''` as
  `false`: select, spreadsheet, video (+ controls, playlist), toggle-card, menu, view-transition, file-upload, code,
  editor (+ image resize, collab), color-picker. A static `="false"` now reads as `false` too (it was truthy).
  `sh-file-upload` no longer renders `multiple="false"` on its native input, and its `multiple` still accepts `null`.
- Toasts (`sh-alert-container` / `ShipAlertService`): each type gets its own icon and colour again (the type was bound
  to `class`, not `color`, so every toast showed the question icon). Toasts are announced once, through the announcer
  (assertive for `error`/`warn`, polite otherwise), instead of twice. `removeAlert()` plays the exit animation before
  removing the toast, or removes it at once under `prefers-reduced-motion`. The close icon is a `<button>` labelled
  "Dismiss", so keyboards can reach it. Toasts are tracked by id, so a new toast no longer re-renders the others.
  New `sh-alert` input `live` (default `true`) turns its `alert`/`status` role off.
- `ShipA11yAnnouncerService`: a polite message no longer cancels an assertive one still waiting to be read.

## 0.27.2

### Added

- `@ship-ui/core/ship-block`: website blocks, slot based like the layouts. Site chrome (`sh-bl-banner`,
  `sh-bl-header` with a built-in mobile menu, `sh-bl-footer`), marketing (`sh-bl-hero`, `sh-bl-logos`,
  `sh-bl-features`, `sh-bl-split`, `sh-bl-steps`, `sh-bl-cta`), conversion (`sh-bl-pricing`, `sh-bl-testimonials`,
  `sh-bl-faq`, `sh-bl-newsletter`) and content (`sh-bl-stats`, `sh-bl-team`, `sh-bl-posts`, `sh-bl-contact`). Every
  block has a default, `type-b` and `type-c` variant (ShipConfig `block<Name>`), reflows at its own width through
  container queries, and reads the new `--block-mw` / `--block-py` / `--block-px` tokens.
- MCP prompt `implement_website`.
- Gap tiers `--gap-y-1..8` / `--gap-x-1..8`: row gaps follow `--pad-y`, column gaps `--pad-x`. Every component's gaps
  now read them, so the density knobs move gaps as well as padding. At the default density they equal `--space-1..8`,
  so nothing moves; `--space-N` stays as the fixed scale.

### Changed

- **ship-sortable**: every sortable reorders on touch with a long press. `touchEnabled` now defaults to `true`
  (`touchActivation` stays `'longpress'`): a touch held still for 300ms picks the item up, a touch that moves first
  still scrolls, and a two-finger touch never picks anything up. Mouse drags still start immediately and keyboard
  reordering is unchanged. `[touchEnabled]="false"` (or `touchActivation="none"`) restores scroll-only touch; see
  [MIGRATION.md](./MIGRATION.md).
- **ship-sortable**: the long-press `touchstart` listener is passive, the context menu / iOS callout is held off while
  a touch is pressed, and a touch drop no longer also clicks the item under the finger.

### Fixed

- Dark `--error-5` and `--success-2` sat off their scale (near-black and grey); they are back on the curve.
- `shSortable` lists that were already rendered when it started (a hydrated server-rendered page) could not be dragged
  until their items changed; it now reads the items after the first render too.

## 0.27.1

### Fixed

- Small form fields (`sh-form-field.small`, `sh-form-field-popover.small`, small datepicker / daterange inputs) are
  32px tall again; since 0.26.0 they rendered at the default 40px.

## 0.27.0

Lazy skins and the `ship` cascade layer. Read [MIGRATION.md](./MIGRATION.md).

### Changed

- Each component carries its own variant × colour styles again, written once against `--c-*` tokens that a colour
  class (`.primary`, `.brand`, …) points at its palette. The default global stylesheet goes from 66 kB to 22 kB
  (8.4 → 4.4 kB gzip) and no longer grows with components an app does not use. Custom `$shipPalettes` colour classes
  work on every component.
- All ShipUI CSS is in `@layer ship`: unlayered app CSS overrides it without `!important` or higher specificity.
- `$ship<Name>` flags and `$shipSkins` only affect the global skins (`sheet`, `tooltip`, `avatar`); `ship-migrate` flags
  the others as not honoured.

### Fixed

- Uncoloured flat and raised selected `sh-chip`s keep their fill (they rendered transparent).
- Coloured `sh-list-item-swipe` actions use the palette's contrast text, not `--base-1` (dark text in dark mode).

## 0.26.0

Component structure normalisation. This release renames tags, CSS custom properties, classes and config keys; run
`npx ship-migrate --dry-run`, then `npx ship-migrate`, and read [MIGRATION.md](./MIGRATION.md) for the changes to make
by hand.

### Breaking

- Every component tag is `sh-*` (`<sh-theme-toggle>`; `<ship-alert-container>` keeps working until 0.27).
- About 40 CSS custom properties follow the `--<abbr>-<style>[-<state>]` naming (tree, list, datepicker, sidenav,
  video, editor, avatar, code, spreadsheet, button, ranking); the `$ship*Shadow` flags now set `--btn-bs` / `--ff-bs` /
  `--chip-bs` on `:root` instead of `--ship-*-shadow`. Full table in MIGRATION.md.
- Single padding tokens (`--card-p`, `--list-p`, …) became `-py` / `-px` pairs fed by the new `--pad-y` / `--pad-x`
  density tiers.
- Variant × colour styling moved into the global stylesheet as skins: import `@ship-ui/core/styles`, or the variant and
  colour classes no longer style anything.
- `shipComponentClasses` no longer stamps a `base` class on hosts without a variant.
- Removed inputs that never rendered anything (`color` on card, button-group, table, toggle-card; `variant` on tabs).
- `SHIP_CONFIG`: `alertVariant` / `cardType` / `tableType` → `alert` / `card` / `table` `{ variant }`; `'event-card'` →
  `eventCard`. `ShipAlertModule` is removed; `Sh*` collab classes are `Ship*`.
- `sh-form-field` `.warning` → `.warn` (alias kept until 0.27).

### Added

- **ship-code**: `@ship-ui/core/ship-code` is published. The document is a persistent B-tree of lines, so edits and
  line/offset lookups are O(log n): typing in a 50,000-line file costs about 3 µs per keystroke in the model. `value`
  and the form control update when typing pauses, on blur and on `flushValue()` (`valueSync` input: `'idle'` default,
  `'immediate'`, `'blur'`).
- **ship-migrate** CLI: rewrites a release's renames in templates (`.html`, inline templates) and styles, warns with
  file:line on anything it cannot decide, `--dry-run`, `--to <version>`, `--help`.
- **ship-styles** CLI: turns the docs config editor's `ship-config.json` / `ship-styles.json` into the
  `@use '@ship-ui/core/styles' with (...)` block.
- Skins: `$shipColors`, `$shipVariants`, `$shipSkins` and `$ship<Name>: false` strip unused styling; `$shipPalettes`
  adds palettes with a colour class on every skin; `$shipPaletteSteps` limits emitted steps.
- `--font-family` token read by the whole type scale.
- `optionalBooleanAttribute` utility; boolean inputs across ~25 components accept attribute syntax
  (`<sh-checkbox readonly>`).
- `ShipConfig` keys for `avatar`, `chartSparkline`, `colorPickerInput`, `editor`, `themeToggle`, `video`,
  `videoPlaylist`, and those components honour them.

### Fixed

- `sh-alert-container` with `inline` no longer toggles the floating stack on hover.
- `sh-code-input`, `sh-lo-stat-goal`, `sh-lo-ranking-item` and `sh-lo-setting` get accessible names from their slotted
  labels, and `sh-lo-setting` keeps that wiring correct when controls render late, are nested, or are named by you.
- `sh-editor` `variant="base"` overrides a project default of `document`; the toolbar reads its `--editor-*` tokens.
- Selected `simple` / `outlined` chips fill with the selection colour; contrast text on coloured surfaces reads
  `--<color>-c8`, so light custom palettes get dark text.
- Shared stylesheets are split per component (datepicker inputs, form-field popover, color-picker input, avatar
  group), so a component no longer carries another one's CSS.

### Docs

- Config editor: import and export of `ship-config.json`, `ship-styles.json` and `app.config.ts`, an "included styles"
  picker for colours, variants and skins, and validation that drops malformed or outdated settings instead of breaking.
- The Breadcrumbs, Chats, Layouts and Videos pages are in search, and Videos is in the navigation.

## 0.25.8

### Added

- **ship-view-transition**: new `@ship-ui/core/ship-view-transition` entry point for iOS-like page transitions on `router-outlet` via the View Transition API. `withShipViewTransitions()` (router feature) plus `provideShipViewTransitions(config)` set the defaults; the `[shViewTransition]` directive animates an outlet and takes a per-outlet `{ in, out, back, duration, easing }` spec so nested outlets can mix and match. Direction is detected (browser back, URL depth, sibling order for tabs) and can be forced per navigation with `info: { shipViewTransition: 'back' | false }` or disabled per route with `data: { shipViewTransition: false }`. Ships `slideFrom*/slideTo*`, `pushBack/pullForward`, `fadeIn/fadeOut`, `scaleIn/scaleOut`, `shrinkBack/growForward` animations and the `shipIosTransitions`, `shipSheetTransitions`, `shipFadeTransitions` presets; `createViewTransition()` makes custom ones. Keyframes are injected lazily on first use and only imported animations end up in the bundle. Snapshots are clipped to the page box (rounded corners included) and to the outlet's parent through nested view transition groups, and reduced motion swaps instantly. `swipeBack` on the outlet adds the iOS edge swipe: dragging from the left edge scrubs a real back navigation, release past halfway to complete or before it to stay, with all other input blocked while the swipe is in flight; `ShipViewTransitions.beginInteractive()` exposes the same scrubber for custom gestures.

- **ship-chart-scales**: new `@ship-ui/core/ship-chart-scales` entry point with pure, dependency-free chart math: `extent`, `linearScale`, `niceStep`, `niceTicks`, `niceDomain`, `linePath` (linear, monotone, step) and `areaPath`. Shared by every Ship chart and usable on its own.
- **ship-chart-sparkline**: new `sh-chart-sparkline`, the first standalone chart: one series, one SVG, no dependency on the rest of Ship. Inputs `data`, `color` (inherits the palette), `curve`, `area`, `dot`, `min`, `max`, `ariaLabel`, plus `animate` / `animationDuration` which tween data changes (a dropped value slides out on the left, an appended one slides in from the right). Every visual is a custom property declared on the host: `--chart-stroke`, `--chart-fill`, `--chart-fill-opacity`, `--chart-stroke-width`, `--chart-dot-size`, `--chart-h`.

### Docs

- New "Sparkline" page under a new Charts section, with a live streaming example.
- New "View Transitions" page under Directives with a routed phone demo (tabs, push/pop detail page, style picker).

## 0.25.7

### Fixed

- **ship-menu**: buttons that belong to components embedded in the `[menu]` content (an `sh-datepicker`, or anything inside an `sh-form-field-popover` such as `sh-datepicker-input` / `sh-daterange-input`) are no longer treated as menu items. They keep their own layout instead of the menu-item styles, are not collected as options, and clicking them no longer refocuses the menu's search input, which previously closed an embedded date range picker after the first date pick. The default `customOptionElementSelectors` is now `button:not(sh-datepicker *, sh-form-field-popover *)` (exported as `MENU_OPTION_SELECTOR`).
- **ship-menu**: the top margin on the first option only applies to direct children of the options list.

### Docs

- New "Menu with Embedded Date Range" example under menus, using signal forms.
