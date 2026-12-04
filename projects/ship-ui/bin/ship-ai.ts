#!/usr/bin/env node
/**
 * Sets a project up for AI coding agents working with ShipUI: registers the ShipUI MCP server with
 * Claude Code, Cursor and VS Code, and writes short ShipUI rules to AGENTS.md (read by Codex, Cursor,
 * Copilot and others), CLAUDE.md and a Cursor rule. Existing files are merged, never overwritten;
 * running it again updates the ShipUI parts in place.
 *
 *   ship-ai init                      # everything, in the current folder
 *   ship-ai init --only claude,cursor # some targets: claude, cursor, vscode, agents
 *   ship-ai init --dry-run            # print what would change
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

const HELP = `Usage: ship-ai init [--only claude,cursor,vscode,agents] [--dry-run]

Registers the ShipUI MCP server and writes ShipUI rules for AI coding agents:
  claude  .mcp.json, CLAUDE.md
  cursor  .cursor/mcp.json, .cursor/rules/ship-ui.mdc
  vscode  .vscode/mcp.json
  agents  AGENTS.md`;

const TARGETS = ['claude', 'cursor', 'vscode', 'agents'] as const;
type Target = (typeof TARGETS)[number];

const args = process.argv.slice(2);
if (args[0] !== 'init' || args.includes('--help') || args.includes('-h')) {
  console.log(HELP);
  process.exit(args[0] === 'init' || args.includes('--help') || args.includes('-h') ? 0 : 2);
}
const dryRun = args.includes('--dry-run');
const onlyIdx = args.indexOf('--only');
const onlyArg = onlyIdx >= 0 ? args[onlyIdx + 1] : undefined;
const only = new Set<Target>(onlyArg ? (onlyArg.split(',').map((s) => s.trim()) as Target[]) : [...TARGETS]);
const bad = [...only].filter((t) => !TARGETS.includes(t));
if (bad.length) {
  console.error(`Unknown target ${bad.join(', ')}.\n\n${HELP}`);
  process.exit(2);
}
for (const a of args.slice(1)) {
  if (a.startsWith('-') && !['--dry-run', '--only'].includes(a)) {
    console.error(`Unknown option ${a}\n\n${HELP}`);
    process.exit(2);
  }
}

const root = process.cwd();
const NPX_ARGS = ['-y', '-p', '@ship-ui/core', 'ship-mcp'];
const START = '<!-- ship-ui:start -->';
const END = '<!-- ship-ui:end -->';

const RULES = `## ShipUI

This project uses ShipUI (\`@ship-ui/core\`), an Angular component library.

- Use ShipUI components before writing custom UI. Find them with the \`ship-ui\` MCP server: \`search_components\`, then \`get_component_details\` for inputs, slots and CSS variables, and \`get_component_examples\` for working code.
- Every component is a standalone import from its own entry point, e.g. \`import { ShipSelect } from '@ship-ui/core/ship-select';\`.
- Some are directives on native elements, not tags: buttons are \`<button shButton>\`, tooltips \`[shTooltip]\`.
- Put children in the component's slots (e.g. \`<sh-icon prefix>\`, \`<span footer>\`); slots are listed by \`get_component_details\`.
- Icons are Phosphor names as \`<sh-icon>\` text (\`<sh-icon>gear-bold</sh-icon>\`); find real names with \`search_icons\` instead of guessing.
- Style with the \`variant\`, \`color\` and \`size\` inputs and the component's CSS variables (\`search_css_variables\`), not by overriding internal classes.
- Before finishing, check every template you changed with the MCP \`validate_template\` tool, or run \`npx -p @ship-ui/core ship-lint src\`.`;

const changes: string[] = [];

function write(file: string, content: string) {
  const rel = relative(root, file);
  const prev = existsSync(file) ? readFileSync(file, 'utf-8') : undefined;
  if (prev === content) return;
  changes.push(`${prev === undefined ? 'create' : 'update'} ${rel}`);
  if (dryRun) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function readJson(file: string): Record<string, any> {
  if (!existsSync(file)) return {};
  const raw = readFileSync(file, 'utf-8');
  try {
    return raw.trim() ? JSON.parse(raw) : {};
  } catch {
    console.error(
      `ship-ai: ${relative(root, file)} is not valid JSON (comments?); add the server by hand:\n${JSON.stringify({ command: 'npx', args: NPX_ARGS })}`
    );
    return { __invalid: true };
  }
}

/** Adds the ship-ui server under `key` (mcpServers / servers), keeping every other server. */
function addServer(file: string, key: 'mcpServers' | 'servers', server: Record<string, unknown>) {
  const json = readJson(file);
  if (json.__invalid) return;
  json[key] = { ...(json[key] ?? {}), 'ship-ui': server };
  write(file, JSON.stringify(json, null, 2) + '\n');
}

/** Replaces the ShipUI block between markers, or appends one. */
function upsertBlock(file: string, block: string) {
  const wrapped = `${START}\n${block}\n${END}`;
  if (!existsSync(file)) return write(file, `${wrapped}\n`);
  const prev = readFileSync(file, 'utf-8');
  const re = new RegExp(`${START}[\\s\\S]*?${END}`);
  write(file, re.test(prev) ? prev.replace(re, wrapped) : `${prev.replace(/\s*$/, '')}\n\n${wrapped}\n`);
}

const server = { command: 'npx', args: NPX_ARGS };

if (only.has('agents')) upsertBlock(join(root, 'AGENTS.md'), RULES);

if (only.has('claude')) {
  addServer(join(root, '.mcp.json'), 'mcpServers', server);
  // CLAUDE.md imports AGENTS.md when both exist, so the rules are written once.
  const usesAgents = only.has('agents') || existsSync(join(root, 'AGENTS.md'));
  upsertBlock(join(root, 'CLAUDE.md'), usesAgents ? 'ShipUI rules for agents: @AGENTS.md' : RULES);
}

if (only.has('cursor')) {
  addServer(join(root, '.cursor/mcp.json'), 'mcpServers', server);
  write(
    join(root, '.cursor/rules/ship-ui.mdc'),
    `---\ndescription: ShipUI (Angular component library) conventions\nglobs: "**/*.html,**/*.ts,**/*.scss"\nalwaysApply: false\n---\n\n${RULES}\n`
  );
}

if (only.has('vscode')) addServer(join(root, '.vscode/mcp.json'), 'servers', { type: 'stdio', ...server });

if (!changes.length) {
  console.log('ShipUI AI setup is already up to date.');
} else {
  console.log((dryRun ? changes.map((c) => `would ${c}`) : changes).join('\n'));
  if (!dryRun) console.log('\nRestart your editor or agent so it picks up the ShipUI MCP server.');
}
