# mcp-server

The ShipUI MCP server, published as the `ship-mcp` bin of `@ship-ui/core`.

- `bun run mcp:update` regenerates the data (`scan.ts` → `components.json`, `examples.json`, `ship-config.json`, `icons.json`).
- `bun run mcp:prep` regenerates the data and bundles the server into `projects/ship-ui/bin/mcp/index.js`.
- `bun run mcp:smoke` starts the bundled server and checks its tools (CI runs it on the in-repo build and on `dist/ship-ui`).
- `bun run mcp:smoke:http` does the same over Streamable HTTP (`ship-mcp --http`); see `docs/hosted-mcp.md`.
- `bun run mcp:start:http` runs the server from source in HTTP mode.
- `bun run mcp:start` runs the server from source.

## Tools

- `search_components`: scored search over selector, name, docs keywords, description, inputs and CSS variables, with synonyms, typo tolerance, `limit`, `kind` and `package` filters.
- `get_component_details`: import, description, usage notes, API and CSS variables; accepts `sh-select`, `select`, `ShipSelect`, `shButton`; `sections` narrows the response.
- `get_component_examples`: docs example source, all or one by name.
- `list_components`: everything, grouped by entry point.
- `search_css_variables`: variables with compiled defaults, by component and/or name.
- `get_ship_config`: the `ShipConfig` keys and the inputs that default to them.
- `get_migration_guide`: `MIGRATION.md`, optionally filtered by `fromVersion`.
- `search_icons`: Phosphor icon names for `<sh-icon>` from `icons.json` (names, Phosphor aliases and a curated UI-word map in `scan.ts`), with typo tolerance, `limit` and `weight`; each result carries its `<sh-icon>` markup.
- `get_setup_instructions`, `get_design_tokens`, `get_css_variable_abbreviations`, `get_icon_guide`: guides.
