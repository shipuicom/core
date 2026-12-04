/**
 * Writes llms.txt and llms-full.txt (https://llmstxt.org) into the docs site's public folder, so AI tools without
 * MCP can learn ShipUI from the website.
 *
 *   bun mcp-server/scan.ts && bun scripts/gen-llms.ts
 *
 * Built from the same data as the MCP server: components.json / examples.json written by scan.ts, plus the setup,
 * icon, design-token and migration text the server returns (fetched from the server itself over stdio).
 */
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://docs.shipui.com';
const OUT = path.join(root, 'projects/design-system/public');
const DATA = path.join(root, 'projects/ship-ui/assets/mcp');

interface Input {
  name: string;
  type: string;
  description?: string;
  defaultValue?: string;
  options?: string[];
  twoWay?: boolean;
  required?: boolean;
}
interface Component {
  name: string;
  selector: string;
  selectorAliases?: string[];
  package?: string;
  kind?: 'component' | 'directive' | 'service';
  description?: string;
  docs?: string;
  keywords?: string[];
  slots?: string[];
  markers?: string[];
  inputs: Input[];
  outputs: { name: string; type: string; description?: string; twoWayOf?: string }[];
  cssVariables: { name: string; defaultValue?: string; description?: string }[];
  examples: { name: string; id: string }[];
}
interface Example {
  name: string;
  path: string;
  html: string;
}

const NOT_COMPONENTS = new Set(['global-variables', 'sheet-variables']);

function readJson<T>(file: string): T {
  if (!fs.existsSync(file))
    throw new Error(`${path.relative(root, file)} missing: run \`bun mcp-server/scan.ts\` first.`);
  return JSON.parse(fs.readFileSync(file, 'utf-8'));
}

// --- MCP text tools ---------------------------------------------------------

/** Calls text tools on the MCP server (source, under bun) and returns their output. */
async function mcpTexts(calls: [string, Record<string, unknown>?][]): Promise<string[]> {
  const child = spawn('bun', [path.join(root, 'mcp-server/index.ts')], { stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  const pending = new Map<number, (msg: any) => void>();
  let buf = '';
  child.stdout.on('data', (d) => {
    buf += d;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      pending.get(msg.id)?.(msg);
      pending.delete(msg.id);
    }
  });
  let nextId = 1;
  const rpc = (method: string, params: unknown): Promise<any> => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`MCP ${method} timed out\n${stderr}`)), 20_000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        msg.error ? reject(new Error(`MCP ${method}: ${msg.error.message}`)) : resolve(msg.result);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  };
  try {
    await rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'gen-llms', version: '1' },
    });
    const out: string[] = [];
    for (const [name, args] of calls) {
      const res = await rpc('tools/call', { name, arguments: args ?? {} });
      const text: string = res.content?.[0]?.text ?? '';
      if (res.isError || !text) throw new Error(`MCP ${name}: ${text || 'empty response'}`);
      out.push(text);
    }
    return out;
  } finally {
    child.kill();
  }
}

/** Drops the text's own H1 and pushes its remaining headings down so it nests under an H2 of ours. */
function nest(markdown: string, depth = 1): string {
  let fence = false;
  return markdown
    .trim()
    .split('\n')
    .filter((line, i) => !(i === 0 && /^# /.test(line)))
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) fence = !fence;
      return !fence && /^#{1,5} /.test(line) ? '#'.repeat(depth) + line : line;
    })
    .join('\n')
    .trim();
}

// --- Docs pages -------------------------------------------------------------

interface Page {
  route: string;
  label: string;
  category: string;
}

/** Labels and categories of the docs pages, from the site's search index in app.config.ts. */
function docsPages(): Page[] {
  const src = fs.readFileSync(path.join(root, 'projects/design-system/src/app/app.config.ts'), 'utf-8');
  const pages: Page[] = [];
  const re = /label: '([^']+)',\s*category: '([^']+)'[^}]*?route: '([^']+)'/g;
  for (let m; (m = re.exec(src));) pages.push({ label: m[1]!, category: m[2]!, route: m[3]! });
  return pages;
}

const url = (route: string) => `${SITE}${route === '/' ? '/' : route}`;
const titleCase = (route: string) =>
  route
    .slice(1)
    .split('-')
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(' ');

/** True when scan.ts only had the docs title to go on (`Title (Category): keywords.`), not a JSDoc summary. */
const isFallback = (c: Component) => !c.description || /^[^:.]+ \([^)]+\)(: |\.$)/.test(c.description);

function firstSentence(s: string): string {
  const flat = s.replace(/\s+/g, ' ').trim();
  const m = flat.match(/^(.+?[.!?])(\s|$)/);
  return (m ? m[1]! : flat).replace(/\s*[:—-]\s*$/, '');
}

function pageSummary(entries: Component[]): string {
  // A page of many parts (blocks, layouts) is better described by its keywords than by its first part.
  const real = entries.length <= 2 ? entries.find((c) => !isFallback(c)) : undefined;
  if (real) return firstSentence(real.description!);
  const kw = [...new Set(entries.flatMap((c) => c.keywords ?? []))].slice(0, 8);
  return kw.length ? `Keywords: ${kw.join(', ')}.` : '';
}

// --- Component rendering ----------------------------------------------------

const code = (s: string) => `\`${s.replace(/`/g, "'")}\``;
const oneLine = (s?: string) => (s ?? '').replace(/\s+/g, ' ').trim();

function importLine(c: Component): string {
  return `import { ${c.name} } from '${c.package ?? '@ship-ui/core'}';`;
}

const MAX_EXAMPLE_LINES = 60;

/**
 * The shortest example that is not a sandbox, preferring basic / base / simple ones. Examples already shown (page
 * examples are shared by every component on the page) and whole-page demos over MAX_EXAMPLE_LINES are skipped.
 */
function pickExample(c: Component, examples: Record<string, Example>, shown: Set<string>): Example | undefined {
  const list = c.examples
    .filter((e) => !shown.has(e.id))
    .map((e) => examples[e.id])
    .filter(
      (e): e is Example =>
        !!e &&
        !!e.html.trim() &&
        !/sandbox|playground/i.test(e.name) &&
        e.html.trim().split('\n').length <= MAX_EXAMPLE_LINES
    );
  const score = (e: Example) => e.html.length * (/^(base|basic|simple|default)/.test(e.name) ? 0.5 : 1);
  return list.sort((a, b) => score(a) - score(b))[0];
}

function renderComponent(c: Component, examples: Record<string, Example>, shown: Set<string>): string {
  const out: string[] = [`### ${c.name}`, ''];
  const kind = c.kind ?? 'component';
  out.push(
    `- Selector: ${code(c.selector)}${c.selectorAliases?.length ? ` (also ${c.selectorAliases.map(code).join(', ')})` : ''}`
  );
  out.push(`- Kind: ${kind}`);
  out.push(`- Import: ${code(importLine(c))}`);
  if (c.description && !isFallback(c)) out.push(`- Description: ${oneLine(c.description)}`);
  out.push('');

  if (c.inputs.length) {
    out.push('Inputs:');
    for (const i of c.inputs) {
      const bits = [code(i.type)];
      if (i.defaultValue !== undefined) bits.push(`default ${code(i.defaultValue)}`);
      const opts = i.options?.filter(Boolean);
      if (opts?.length) bits.push(`options ${opts.map(code).join(' | ')}`);
      if (i.required) bits.push('required');
      if (i.twoWay) bits.push('two-way (model)');
      const desc = oneLine(i.description);
      out.push(`- ${code(i.name)}: ${bits.join(', ')}${desc ? `. ${desc}` : ''}`);
    }
    out.push('');
  }
  const outputs = c.outputs.filter((o) => !o.twoWayOf);
  if (outputs.length) {
    out.push('Outputs:');
    for (const o of outputs)
      out.push(`- ${code(o.name)}: ${code(o.type)}${o.description ? `. ${oneLine(o.description)}` : ''}`);
    out.push('');
  }
  if (c.slots?.length) {
    out.push(`Slots (content projection): ${c.slots.map(code).join(', ')}`, '');
  }
  if (c.markers?.length) {
    out.push(`Markers (attributes read on children): ${c.markers.map(code).join(', ')}`, '');
  }
  if (c.cssVariables.length) {
    out.push('CSS variables:');
    for (const v of c.cssVariables)
      out.push(
        `- ${code(v.name)}${v.defaultValue ? `: ${code(oneLine(v.defaultValue))}` : ''}${v.description ? ` (${oneLine(v.description)})` : ''}`
      );
    out.push('');
  }
  const ex = pickExample(c, examples, shown);
  if (ex) {
    shown.add(c.examples.find((e) => examples[e.id] === ex)!.id);
    out.push(`Example (${ex.name}):`, '', '```html', ex.html.trim(), '```', '');
  }
  return out.join('\n').trimEnd();
}

// --- Main -------------------------------------------------------------------

const components = readJson<Component[]>(path.join(DATA, 'components.json')).filter(
  (c) => !NOT_COMPONENTS.has(c.selector) && c.kind !== 'service'
);
const services = readJson<Component[]>(path.join(DATA, 'components.json')).filter(
  (c) => c.kind === 'service' && !NOT_COMPONENTS.has(c.selector)
);
const examples = readJson<Record<string, Example>>(path.join(DATA, 'examples.json'));
const version: string = readJson<{ version: string }>(path.join(root, 'projects/ship-ui/package.json')).version;

// Every docs route a component points at, plus the search index for labels; components without their own page
// follow the page of their entry point (package).
const pageByPackage = new Map<string, string>();
for (const c of components)
  if (c.docs && c.package && !pageByPackage.has(c.package)) pageByPackage.set(c.package, c.docs);
const pageOf = (c: Component) => c.docs ?? (c.package ? pageByPackage.get(c.package) : undefined);

const searchPages = docsPages();
const meta = new Map(searchPages.map((p) => [p.route, p]));
const byPage = new Map<string, Component[]>();
for (const c of components) {
  const route = pageOf(c);
  if (!route) continue;
  if (!byPage.has(route)) byPage.set(route, []);
  byPage.get(route)!.push(c);
}
// Guide pages linked by hand in llms.txt; any other page of the search index without component data (e.g. /sheets)
// still gets a link.
const GUIDES = new Set([
  '/',
  '/getting-started',
  '/theming',
  '/palettes',
  '/spacing',
  '/typography',
  '/theme-editor',
  '/tooling',
  '/upgrading',
]);
for (const p of searchPages) if (!GUIDES.has(p.route) && !byPage.has(p.route)) byPage.set(p.route, []);
const componentPages = [...byPage.keys()]
  .map((route) => ({
    route,
    label: meta.get(route)?.label ?? titleCase(route),
    category: meta.get(route)?.category ?? 'Components',
  }))
  .sort((a, b) => a.label.localeCompare(b.label));
const unpaged = components.filter((c) => !pageOf(c));

const SUMMARY =
  'ShipUI (`@ship-ui/core`) is a signal-based, zoneless Angular component library (Angular 19+): standalone ' +
  'components and directives with `sh-*` selectors (`<sh-select>`, `[shButton]`, …), themed through CSS variables ' +
  '(1–12 colour scales, typography, shape and density tokens), with a Phosphor icon font subset at build time by ' +
  '`ship-fg`. Each component lives in its own secondary entry point, e.g. `@ship-ui/core/ship-button`.';

const [setup, icons, tokens, migration] = await mcpTexts([
  ['get_setup_instructions'],
  ['get_icon_guide'],
  ['get_design_tokens'],
  ['get_migration_guide'],
]);

// llms.txt -----------------------------------------------------------------
const guide = (route: string, label: string, desc: string) => `- [${label}](${url(route)}): ${desc}`;
const pageLine = (p: { route: string; label: string }) => {
  const entries = byPage.get(p.route)!;
  const sels = entries.filter((c) => c.docs === p.route).map((c) => c.selector);
  const shown = sels.slice(0, 4).map(code).join(', ') + (sels.length > 4 ? ` +${sels.length - 4} more` : '');
  const summary = pageSummary(entries.filter((c) => c.docs === p.route));
  return `- [${p.label}](${url(p.route)})${[shown, summary].filter(Boolean).length ? ': ' : ''}${[shown, summary].filter(Boolean).join('. ')}`;
};
const categories = ['Components', 'Form Fields', 'Layout', 'Charts', 'Directives', 'Theme'];
const grouped = new Map<string, typeof componentPages>();
for (const p of componentPages) {
  if (!grouped.has(p.category)) grouped.set(p.category, []);
  grouped.get(p.category)!.push(p);
}
const groupOrder = [...grouped.keys()].sort(
  (a, b) => (categories.indexOf(a) + 1 || 99) - (categories.indexOf(b) + 1 || 99) || a.localeCompare(b)
);

const llms = [
  '# ShipUI',
  '',
  `> ${SUMMARY}`,
  '',
  `Current version: ${version}. Install with \`npm i -S @ship-ui/core\`. The full reference for every component (imports, inputs, outputs, slots, CSS variables and an example) is in [llms-full.txt](${SITE}/llms-full.txt).`,
  '',
  '## Getting started',
  '',
  guide(
    '/getting-started',
    'Getting started',
    'install the package, add the global styles, the asset glob in angular.json and the icon font scripts.'
  ),
  guide('/', 'Overview', 'what ShipUI is and the component catalogue.'),
  '',
  '## Theming',
  '',
  guide(
    '/theming',
    'Theming & styles',
    'how components read the colour, sheet and form-field CSS variables, and how to override them.'
  ),
  guide(
    '/palettes',
    'Palettes',
    'the primary / accent / warn / error / success / base colour scales (1–12, gradients, contrast colours).'
  ),
  guide('/spacing', 'Spacing & density', 'fixed spacing steps and the density-driven padding and gap tiers.'),
  guide('/typography', 'Typography', 'display, title, paragraph and code font tokens.'),
  guide('/theme-editor', 'Theme editor', 'build a theme visually and export the generated styles.'),
  '',
  '## Tooling',
  '',
  guide(
    '/tooling',
    'Developer tools',
    '`ship-ai init` sets up AI agents (MCP server + AGENTS.md / CLAUDE.md rules), the `ship-mcp` MCP server, `ship-lint` template checks for CI, editor snippets and the `ship-fg` icon font CLI.'
  ),
  '',
  '## Upgrading',
  '',
  guide('/upgrading', 'Upgrading', 'the migration guide per version and the `ship-migrate` codemod.'),
  '',
  ...groupOrder.flatMap((g) => [`## ${g}`, '', ...grouped.get(g)!.map(pageLine), '']),
  '## Optional',
  '',
  `- [llms-full.txt](${SITE}/llms-full.txt): every component's API, CSS variables and an example, plus the setup, icon, design-token and migration guides in one file.`,
  '- [npm package](https://www.npmjs.com/package/@ship-ui/core): `@ship-ui/core`.',
  '- [Source](https://github.com/shipuicom/core): GitHub repository.',
  '',
].join('\n');

// llms-full.txt ------------------------------------------------------------
const full = [
  '# ShipUI',
  '',
  `> ${SUMMARY}`,
  '',
  `Version ${version}. Docs: ${SITE}. Generated from the same component data as the ShipUI MCP server (\`npx -y -p @ship-ui/core ship-mcp\`).`,
  '',
  '## Setup',
  '',
  nest(setup),
  '',
  '## Icons',
  '',
  nest(icons),
  '',
  '## Design tokens',
  '',
  nest(tokens),
  '',
  '## Components',
  '',
  'Every component and directive is standalone: add the class to the `imports` of the component that uses it. Inputs accept plain attributes for string values (`color="primary"`) and bindings otherwise. Slots are CSS selectors for projected children (a child matching one goes to that spot; other children are the main content). Markers are attributes the component looks for on its children.',
  '',
  ...componentPages.flatMap((p) => {
    const shown = new Set<string>();
    return [
      `## ${p.label}`,
      '',
      `Docs: ${url(p.route)}`,
      '',
      ...byPage
        .get(p.route)!
        .sort(
          (a, b) => Number(b.docs === p.route) - Number(a.docs === p.route) || b.examples.length - a.examples.length
        )
        .flatMap((c) => [renderComponent(c, examples, shown), '']),
    ];
  }),
  ...(unpaged.length
    ? ['## Other components', '', ...unpaged.flatMap((c) => [renderComponent(c, examples, new Set()), ''])]
    : []),
  ...(services.length
    ? [
        '## Services',
        '',
        ...services.flatMap((s) => [
          `- ${code(s.name)}: ${code(importLine(s))}${s.description ? `. ${firstSentence(s.description)}` : ''}`,
        ]),
        '',
      ]
    : []),
  '## Migration guide',
  '',
  nest(migration),
  '',
].join('\n');

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'llms.txt'), llms);
fs.writeFileSync(path.join(OUT, 'llms-full.txt'), full);
console.log(
  `Generated llms.txt (${componentPages.length} component pages, ${(llms.length / 1024).toFixed(1)} KB) and llms-full.txt (${components.length} components, ${(full.length / 1024).toFixed(0)} KB) in ${path.relative(root, OUT)}`
);
