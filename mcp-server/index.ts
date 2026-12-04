#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { formatReport, validateTemplate } from '../projects/ship-ui/bin/src/validate-template';
import { ICON_WEIGHTS, loadIcons, searchIcons } from './icons';
import { parseCliArgs, startHttpServer } from './http';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Bundled: the binary is <pkg>/bin/mcp/index.js and the data <pkg>/assets/mcp/.
// Local dev (`bun mcp-server/index.ts`): scan.ts also writes a copy next to this file.
const DATA_CANDIDATES = [
  path.join(__dirname, '../../assets/mcp/components.json'),
  path.join(__dirname, 'components.json'),
  path.join(__dirname, '../projects/ship-ui/assets/mcp/components.json'),
];
const DATA_FILE = DATA_CANDIDATES.find((f) => fs.existsSync(f)) ?? DATA_CANDIDATES[0]!;

interface ComponentData {
  name: string;
  selector: string;
  selectorAliases?: string[];
  package?: string;
  kind?: 'component' | 'directive' | 'service';
  path: string;
  /** One-line summary. */
  description?: string;
  /** Usage notes from the docs page, markdown. */
  usage?: string;
  /** Docs site route, e.g. `/selects`. */
  docs?: string;
  keywords?: string[];
  /** `<ng-content select>` values: where projected children go. */
  slots?: string[];
  /** Attributes the component looks for on its children, e.g. `sort-handle`. */
  markers?: string[];
  inputs: {
    name: string;
    type: string;
    description?: string;
    defaultValue?: string;
    options?: string[];
    twoWay?: boolean;
    required?: boolean;
    transform?: string;
    acceptsAttribute?: boolean;
    configKey?: string;
  }[];
  outputs: { name: string; type: string; description?: string; twoWayOf?: string }[];
  methods: { name: string; parameters: string; returnType: string; description?: string }[];
  cssVariables: { name: string; defaultValue?: string; description?: string }[];
  /** References into examples.json. */
  examples: { name: string; id: string }[];
}
interface ExampleSource {
  name: string;
  path: string;
  html: string;
  ts: string;
}

let cache: ComponentData[] | undefined;
function loadData(): ComponentData[] {
  if (cache) return cache;
  if (!fs.existsSync(DATA_FILE)) {
    console.error(`ShipUI MCP: component data not found (looked in ${DATA_CANDIDATES.join(', ')})`);
    return [];
  }
  return (cache = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8')));
}

// Example sources are stored once (a page example is shared by many blocks) next to components.json.
let examplesCache: Record<string, ExampleSource> | undefined;
function loadExamples(): Record<string, ExampleSource> {
  if (examplesCache) return examplesCache;
  const file = path.join(path.dirname(DATA_FILE), 'examples.json');
  return (examplesCache = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')) : {});
}

/** A component with its example references resolved to source. */
function withExamples(c: ComponentData) {
  const sources = loadExamples();
  return {
    ...c,
    examples: c.examples.map((e) => {
      const src = sources[e.id];
      return { name: e.name, id: e.id, path: src?.path, html: src?.html ?? '', ts: src?.ts ?? '' };
    }),
  };
}

// --- Package metadata -------------------------------------------------------

/** Reads a file shipped with the package: `<pkg>/<rel>` when bundled, `projects/ship-ui/<rel>` in the repo. */
function packageFile(rel: string): string | undefined {
  return [path.join(__dirname, '../..', rel), path.join(__dirname, '../projects/ship-ui', rel)].find((f) => {
    if (!fs.existsSync(f)) return false;
    if (rel !== 'package.json') return true;
    try {
      return JSON.parse(fs.readFileSync(f, 'utf-8')).name === '@ship-ui/core';
    } catch {
      return false;
    }
  });
}

const PACKAGE_VERSION: string = (() => {
  const file = packageFile('package.json');
  return file ? JSON.parse(fs.readFileSync(file, 'utf-8')).version : '0.0.0';
})();

interface ConfigProp {
  name: string;
  type: string;
  description?: string;
}
interface ConfigData {
  file: string;
  interfaces: Record<string, ConfigProp[]>;
  keys: (ConfigProp & { usedBy: { selector: string; input: string }[] })[];
}
let configCache: ConfigData | undefined;
function loadConfig(): ConfigData | undefined {
  if (configCache) return configCache;
  const file = path.join(path.dirname(DATA_FILE), 'ship-config.json');
  return (configCache = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')) : undefined);
}

// --- Lookup -----------------------------------------------------------------

/** `sh-select`, `select`, `ShipSelect`, `[shButton]`, `shButton` → `select` / `button` (dashes dropped). */
function lookupKey(s: string): string {
  const attr = s.match(/\[([^\]=]+)\]/)?.[1];
  return (attr ?? s)
    .trim()
    .replace(/^ship-?/i, '')
    .replace(/^sh-?/i, '')
    .replace(/(-?(component|directive|service))$/i, '')
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();
}

/** How "plain" an entry is, so `sh-select` beats `ship-select-service` or `sh-icon[closedIcon]` for the same key. */
function entryRank(c: ComponentData): number {
  return (c.kind === 'service' ? 2 : 0) + (/^[\w-]+\[/.test(c.selector) ? 1 : 0);
}

/** Finds a component by selector, alias, class name or bare name, in that order. */
function findComponent(query: string): ComponentData | undefined {
  const components = loadData();
  const q = query.trim();
  const lower = q.toLowerCase();
  const exact =
    components.find((c) => c.selector === q) ??
    components.find(
      (c) => c.selector.toLowerCase() === lower || c.selectorAliases?.some((a) => a.toLowerCase() === lower)
    ) ??
    components.find((c) => c.name.toLowerCase() === lower);
  if (exact) return exact;
  const key = lookupKey(q);
  if (!key) return undefined;
  const byKey = components.filter(
    (c) =>
      lookupKey(c.selector) === key || lookupKey(c.name) === key || c.selectorAliases?.some((a) => lookupKey(a) === key)
  );
  if (byKey.length) return byKey.sort((a, b) => entryRank(a) - entryRank(b))[0];
  const synonym = SYNONYMS[lower] ?? SYNONYMS[key];
  if (synonym) return findComponent(synonym[0]!);
  return undefined;
}

function notFound(query: string) {
  const suggestions = searchComponents(query, { limit: 5 }).map((r) => r.selector);
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: `Component "${query}" not found.${suggestions.length ? ` Did you mean: ${suggestions.join(', ')}?` : ' Try search_components.'}`,
      },
    ],
  };
}

// --- Search -----------------------------------------------------------------

/** Words people search with → the stem of the ShipUI entry that does it. */
const SYNONYMS: Record<string, string[]> = {
  dropdown: ['select'],
  'drop down': ['select'],
  combobox: ['select'],
  'combo box': ['select'],
  autocomplete: ['select'],
  typeahead: ['select'],
  listbox: ['select'],
  multiselect: ['select'],
  modal: ['dialog'],
  popup: ['dialog'],
  lightbox: ['dialog'],
  toast: ['alert'],
  snackbar: ['alert'],
  notification: ['alert'],
  banner: ['alert', 'bl-banner'],
  sidebar: ['sidenav'],
  drawer: ['sidenav'],
  navigation: ['sidenav'],
  'date picker': ['datepicker'],
  date: ['datepicker'],
  calendar: ['datepicker'],
  'date range': ['daterange-input'],
  daterange: ['daterange-input'],
  'time picker': ['datepicker'],
  switch: ['toggle'],
  slider: ['range-slider'],
  range: ['range-slider'],
  grid: ['table'],
  datagrid: ['table'],
  'data table': ['table'],
  datatable: ['table'],
  badge: ['chip'],
  tag: ['chip'],
  pill: ['chip'],
  loader: ['spinner'],
  loading: ['spinner', 'progress-bar'],
  progress: ['progress-bar'],
  wizard: ['stepper'],
  steps: ['stepper'],
  collapse: ['accordion'],
  collapsible: ['accordion'],
  expansion: ['accordion'],
  disclosure: ['accordion'],
  upload: ['file-upload'],
  dropzone: ['file-upload'],
  otp: ['code-input'],
  pin: ['code-input'],
  'verification code': ['code-input'],
  input: ['form-field'],
  textfield: ['form-field'],
  'text field': ['form-field'],
  textarea: ['form-field'],
  'rich text': ['editor'],
  wysiwyg: ['editor'],
  excel: ['spreadsheet'],
  sheet: ['spreadsheet'],
  'tree view': ['tree'],
  treeview: ['tree'],
  drag: ['sortable'],
  dnd: ['sortable'],
  'drag and drop': ['sortable'],
  reorder: ['sortable'],
  'color picker': ['color-picker'],
  colour: ['color-picker'],
  'dark mode': ['theme-toggle'],
  theme: ['theme-toggle'],
  player: ['video'],
  'command palette': ['spotlight'],
  'command menu': ['spotlight'],
  cmdk: ['spotlight'],
  shortcut: ['kbd', 'a11y-keybinding'],
  hotkey: ['a11y-keybinding'],
  keybinding: ['a11y-keybinding'],
  navbar: ['bl-header'],
  header: ['bl-header'],
  footer: ['bl-footer'],
  hero: ['bl-hero'],
  pricing: ['bl-pricing'],
  faq: ['bl-faq'],
  testimonial: ['bl-testimonials'],
  newsletter: ['bl-newsletter'],
  'landing page': ['bl-hero'],
  'empty state': ['lo-empty-state'],
  kpi: ['lo-stat'],
  dropdownmenu: ['menu'],
  'context menu': ['menu'],
  popper: ['popover'],
  hint: ['tooltip'],
  infinite: ['virtual-scroll'],
  virtualization: ['virtual-scroll'],
  mask: ['input-mask'],
  divider: ['divider'],
  separator: ['divider'],
  breadcrumb: ['breadcrumbs'],
  'page transition': ['view-transition'],
  screenreader: ['screenreader'],
  'screen reader': ['screenreader'],
};

function tokens(s: string): string[] {
  return s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Optimal string alignment distance, capped: enough for one or two typos. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
    }
  }
  return d[a.length]![b.length]!;
}
function typoMatch(term: string, word: string): boolean {
  if (term.length < 4 || word.length < 4) return false;
  return editDistance(term, word, term.length >= 7 ? 2 : 1) <= (term.length >= 7 ? 2 : 1);
}

interface SearchOptions {
  limit?: number;
  kind?: string;
  package?: string;
}
interface SearchHit {
  component: ComponentData;
  selector: string;
  score: number;
  matchedOn: string[];
}

/** Query terms: the whole phrase, its words, the words joined (`date picker` → `datepicker`) and synonym stems. */
function queryTerms(query: string): { term: string; weight: number; via?: string }[] {
  const words = tokens(query);
  const phrase = words.join(' ');
  const terms = new Map<string, { term: string; weight: number; via?: string }>();
  const add = (term: string, weight: number, via?: string) => {
    const prev = terms.get(term);
    if (!prev || prev.weight < weight) terms.set(term, { term, weight, via });
  };
  if (words.length > 1) add(words.join(''), 1);
  for (const w of words) add(w, words.length > 1 ? 0.6 : 1);
  for (const key of new Set([phrase, words.join(''), ...words])) {
    for (const stem of SYNONYMS[key] ?? [])
      add(stem.replace(/-/g, ''), key === phrase || key === words.join('') ? 0.95 : 0.55, key);
    // plural → singular ("selects", "dialogs")
    if (key.length > 4 && key.endsWith('s')) add(key.slice(0, -1), words.length > 1 ? 0.55 : 0.9);
  }
  return [...terms.values()];
}

function scoreComponent(
  c: ComponentData,
  terms: ReturnType<typeof queryTerms>
): { score: number; matchedOn: Set<string> } {
  const stem = lookupKey(c.selector);
  const stemParts = tokens(c.selector.replace(/([a-z0-9])([A-Z])/g, '$1-$2')).filter((t) => t !== 'sh' && t !== 'ship');
  const nameParts = tokens(c.name.replace(/([a-z0-9])([A-Z])/g, '$1 $2')).filter((t) => t !== 'ship');
  const keywords = (c.keywords ?? []).map((k) => k.toLowerCase());
  const keywordWords = keywords.flatMap(tokens);
  const description = (c.description ?? '').toLowerCase();
  const inputNames = c.inputs.map((i) => i.name.toLowerCase());
  const cssNames = c.cssVariables.map((v) => v.name.toLowerCase());

  let score = 0;
  const matchedOn = new Set<string>();
  for (const { term, weight, via } of terms) {
    let best = 0;
    let field = '';
    const consider = (points: number, f: string) => {
      if (points > best) [best, field] = [points, f];
    };
    if (stem === term) consider(100, 'selector');
    else if (stem.startsWith(term)) consider(55, 'selector');
    else if (stem.includes(term) && term.length >= 3) consider(40, 'selector');
    else if (stemParts.includes(term) || nameParts.includes(term)) consider(45, 'selector');
    else if (stemParts.some((p) => typoMatch(term, p)) || typoMatch(term, stem)) consider(35, 'selector~');
    if (c.name.toLowerCase().includes(term) && term.length >= 3) consider(30, 'name');
    if (keywords.includes(term) || keywords.some((k) => k.replace(/\s+/g, '') === term)) consider(28, 'keywords');
    else if (keywordWords.includes(term)) consider(18, 'keywords');
    else if (keywordWords.some((k) => typoMatch(term, k))) consider(12, 'keywords~');
    if (term.length >= 4 && new RegExp(`\\b${term}`).test(description)) consider(8, 'description');
    if (inputNames.includes(term)) consider(6, 'inputs');
    else if (term.length >= 4 && inputNames.some((n) => n.includes(term))) consider(4, 'inputs');
    if (term.length >= 3 && cssNames.some((n) => n.includes(`-${term}`))) consider(3, 'cssVariables');
    if (best) {
      score += best * weight;
      matchedOn.add(via ? `${field} (synonym of "${via}")` : field);
    }
  }
  // Prefer the plain element over services and qualified selectors (`sh-icon[closedIcon]`) on ties.
  score *= 1 - entryRank(c) * 0.08;
  return { score, matchedOn };
}

function searchComponents(query: string, opts: SearchOptions = {}): SearchHit[] {
  const terms = queryTerms(query);
  if (!terms.length) return [];
  return loadData()
    .filter((c) => !opts.kind || c.kind === opts.kind)
    .filter((c) => !opts.package || (c.package ?? '').includes(opts.package))
    .map((c) => {
      const { score, matchedOn } = scoreComponent(c, terms);
      return { component: c, selector: c.selector, score, matchedOn: [...matchedOn] };
    })
    .filter((h) => h.score >= 6)
    .sort((a, b) => b.score - a.score || a.selector.localeCompare(b.selector))
    .slice(0, Math.max(1, Math.min(opts.limit ?? 10, 50)));
}

// --- Responses --------------------------------------------------------------

function importLine(c: ComponentData): string | undefined {
  if (c.selector === 'global-variables' || c.selector === 'sheet-variables') return undefined;
  return `import { ${c.name} } from '${c.package ?? '@ship-ui/core'}';`;
}

const SECTIONS = ['api', 'slots', 'css', 'examples', 'usage'] as const;
type Section = (typeof SECTIONS)[number];

/** Component details; examples are listed by name (full source comes from get_component_examples). */
function componentDetails(c: ComponentData, sections: readonly Section[] = SECTIONS) {
  const has = (s: Section) => sections.includes(s);
  return {
    name: c.name,
    selector: c.selector,
    ...(c.selectorAliases ? { selectorAliases: c.selectorAliases } : {}),
    kind: c.kind,
    package: c.package,
    import: importLine(c),
    path: c.path,
    docs: c.docs ? `https://docs.shipui.com${c.docs}` : undefined,
    description: c.description,
    keywords: c.keywords,
    ...(has('usage') && c.usage ? { usage: c.usage } : {}),
    ...(has('slots') && (c.slots || c.markers)
      ? {
          ...(c.slots
            ? {
                slots: c.slots,
                slotsHint:
                  'Content projection: a child matching one of these CSS selectors goes to that spot (e.g. <sh-icon prefix>, <span footer>); other children are the main content.',
              }
            : {}),
          ...(c.markers
            ? {
                markers: c.markers,
                markersHint: 'Attributes this component looks for on its children (e.g. a drag handle).',
              }
            : {}),
        }
      : {}),
    ...(has('api') ? { inputs: c.inputs, outputs: c.outputs, methods: c.methods } : {}),
    ...(has('css') ? { cssVariables: c.cssVariables } : {}),
    ...(has('examples')
      ? {
          examples: c.examples.map((e) => e.name),
          ...(c.examples.length
            ? { examplesHint: `get_component_examples { selector: "${c.selector}", name } returns the source.` }
            : {}),
        }
      : {}),
  };
}

function json(value: unknown) {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}
function text(value: string) {
  return { content: [{ type: 'text', text: value }] };
}

// --- Migration guide --------------------------------------------------------

interface MigrationSection {
  title: string;
  version?: string;
  body: string;
}
function migrationSections(): MigrationSection[] | undefined {
  const file = packageFile('MIGRATION.md');
  if (!file) return undefined;
  const sections: MigrationSection[] = [];
  let part = '';
  let current: MigrationSection | undefined;
  for (const line of fs.readFileSync(file, 'utf-8').split('\n')) {
    const top = line.match(/^# (.+)/);
    const h2 = line.match(/^## (.+)/);
    if (top) part = top[1]!.trim();
    if (h2 || top) {
      if (current) sections.push(current);
      const title = (h2 ?? top)![1]!.trim();
      const version = title.match(/^v?(\d+\.\d+\.\d+)/)?.[1] ?? (/^unreleased/i.test(title) ? 'unreleased' : undefined);
      current = { title: h2 && part && !version ? `${part}: ${title}` : title, version, body: line + '\n' };
      continue;
    }
    if (current) current.body += line + '\n';
  }
  if (current) sections.push(current);
  return sections.filter((s) => s.body.trim().split('\n').length > 1);
}
function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

function cssVar(v: { name: string; defaultValue?: string }) {
  return `- \`${v.name}\`${v.defaultValue ? `: \`${v.defaultValue}\`` : ''}`;
}

/** Every global token as generated from styles/core/core/variables.scss, grouped by family. */
function globalTokenList(components: ComponentData[]): string {
  const vars = components.find((c) => c.selector === 'global-variables')?.cssVariables ?? [];
  const groups: [string, RegExp][] = [
    ['Palette scales (1–12, gradients g2/g3, contrast c8)', /^--(primary|accent|warn|error|success|base)-/],
    ['Typography', /^--(display|title|paragraph|code)-|^--font-/],
    ['Shape', /^--shape-/],
    ['Spacing: fixed steps', /^--space-/],
    ['Spacing: density-driven padding / gap tiers', /^--(pad|gap)-/],
    ['Shadows & borders', /^--(box-shadow|border)-/],
    ['Website blocks', /^--block-/],
  ];
  const used = new Set<string>();
  const sections = groups.map(([title, re]) => {
    const list = vars.filter((v) => re.test(v.name) && !used.has(v.name));
    list.forEach((v) => used.add(v.name));
    return list.length ? `### ${title}\n${list.map(cssVar).join('\n')}` : '';
  });
  const rest = vars.filter((v) => !used.has(v.name));
  if (rest.length) sections.push(`### Other\n${rest.map(cssVar).join('\n')}`);
  return sections.filter(Boolean).join('\n\n');
}

/** Component variable prefixes (`--btn-*` → [shButton]) derived from the scanned stylesheets. */
function componentPrefixList(components: ComponentData[]): string {
  const shared = new Set(['sheet', 'ff', 'c', 'loader', 'chip', 'pad', 'gap', 'base', 'primary']);
  const byPrefix = new Map<string, Set<string>>();
  for (const c of components) {
    if (c.selector === 'global-variables' || c.selector === 'sheet-variables') continue;
    const counts = new Map<string, number>();
    for (const v of c.cssVariables) {
      const p = v.name.slice(2).split('-')[0]!;
      if (!shared.has(p)) counts.set(p, (counts.get(p) ?? 0) + 1);
    }
    const top = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!top) continue;
    if (!byPrefix.has(top)) byPrefix.set(top, new Set());
    byPrefix.get(top)!.add(c.selector);
  }
  return [...byPrefix]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([p, sels]) => `- \`--${p}-*\`: ${[...sels].map((s) => `\`${s}\``).join(', ')}`)
    .join('\n');
}

/**
 * Handlers are recorded here, then applied to a fresh `Server` by `createServer()`. A server can only be connected
 * to one transport, and stateless Streamable HTTP needs a new server + transport per request, so the handlers below
 * register against this recorder rather than a single instance.
 */
const registrations: ((target: Server) => void)[] = [];
const server = {
  setRequestHandler: ((schema, handler) => {
    registrations.push((target) => target.setRequestHandler(schema, handler));
  }) as Server['setRequestHandler'],
};

/** A fully configured ShipUI MCP server (tools, resources, prompts), not yet connected to a transport. */
export function createServer(): Server {
  const instance = new Server(
    { name: 'ship-ui-mcp', version: PACKAGE_VERSION },
    { capabilities: { resources: {}, tools: {}, prompts: {} } }
  );
  for (const register of registrations) register(instance);
  return instance;
}

/**
 * Resources: Each component is a resource.
 */
server.setRequestHandler(ListResourcesRequestSchema, async () => {
  const components = loadData();
  return {
    resources: components.map((c) => ({
      uri: `ship-ui://components/${c.selector}`,
      name: c.name,
      description: c.description ?? `ShipUI ${c.kind ?? 'component'}: ${c.selector}`,
      mimeType: 'application/json',
    })),
  };
});

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  const selector = decodeURIComponent(request.params.uri.replace(/^ship-ui:\/\/components\//, ''));
  const component = findComponent(selector);

  if (!component) {
    throw new Error(`Component ${selector} not found`);
  }

  return {
    contents: [
      {
        uri: request.params.uri,
        mimeType: 'application/json',
        text: JSON.stringify(withExamples(component), null, 2),
      },
    ],
  };
});

/**
 * Tools: SEARCH, GET_USAGE, SETUP, DESIGN_TOKENS, ABBREVIATIONS, ICONS
 */
server.setRequestHandler(ListToolsRequestSchema, async () => {
  // Every tool only reads the bundled data.
  const tools = [
    {
      name: 'search_components',
      description:
        'Search ShipUI components, directives and services. Scores selector, name, docs keywords, description, input names and CSS variables; understands common synonyms (dropdown, modal, toast, sidebar, date picker, autocomplete, …) and small typos. Returns the best matches first with what they matched on.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'What you are looking for, e.g. "date picker", "modal", "sh-select"' },
          limit: { type: 'number', description: 'Maximum results (default 10, max 50)' },
          kind: { type: 'string', enum: ['component', 'directive', 'service'], description: 'Only this kind' },
          package: { type: 'string', description: 'Only entries whose package contains this, e.g. "ship-block"' },
        },
        required: ['query'],
      },
    },
    {
      name: 'get_component_details',
      description:
        "Get a component's import, description, docs usage notes, slots (where projected children go, e.g. [prefix], [footer]), inputs/outputs/methods and CSS variables. Accepts any form of the name: sh-select, select, ShipSelect, [shButton], shButton. Examples are listed by name; fetch their source with get_component_examples.",
      inputSchema: {
        type: 'object',
        properties: {
          selector: {
            type: 'string',
            description: 'Selector, class name or bare name (e.g. sh-select, ShipSelect, button)',
          },
          sections: {
            type: 'array',
            items: { type: 'string', enum: ['api', 'slots', 'css', 'examples', 'usage'] },
            description: 'Limit the response to these parts (default: all)',
          },
        },
        required: ['selector'],
      },
    },
    {
      name: 'validate_template',
      description:
        "Check an Angular template that uses ShipUI before you finish: unknown sh-* elements and sh* directives, unknown or removed inputs, values outside an input's options (variant, color, size…), missing required inputs, [(x)] on inputs that are not models, and attributes that are neither inputs nor slots. Pass the component's TypeScript too to check that every ShipUI class is in imports. Returns errors and warnings with line numbers and fixes.",
      inputSchema: {
        type: 'object',
        properties: {
          html: { type: 'string', description: 'The template (HTML file content or the inline template string)' },
          ts: { type: 'string', description: 'The component TypeScript, to check imports (optional)' },
        },
        required: ['html'],
      },
    },
    {
      name: 'get_component_examples',
      description: "Get the HTML and TypeScript source of a component's docs examples (all of them, or one by name).",
      inputSchema: {
        type: 'object',
        properties: {
          selector: { type: 'string', description: 'Selector, class name or bare name' },
          name: { type: 'string', description: 'Example name from get_component_details (optional)' },
        },
        required: ['selector'],
      },
    },
    {
      name: 'list_components',
      description:
        'List every ShipUI component, directive and service, grouped by package (entry point), with a one-line summary.',
      inputSchema: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['component', 'directive', 'service'], description: 'Only this kind' },
          package: { type: 'string', description: 'Only packages containing this, e.g. "ship-layout"' },
        },
      },
    },
    {
      name: 'search_css_variables',
      description:
        'Find CSS custom properties with their compiled default values: by component (all of its variables) and/or by a query matched against variable names (e.g. "bg-h", "radius", "pad").',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Part of a variable name or a word like radius, padding, shadow' },
          component: {
            type: 'string',
            description: 'Selector, class name or bare name; "global" for design tokens, "sheet" for the sheet skin',
          },
          limit: { type: 'number', description: 'Maximum results (default 50)' },
        },
      },
    },
    {
      name: 'get_ship_config',
      description:
        'Get the ShipConfig interface (provided with the SHIP_CONFIG injection token): every key with its type and docs, and which component inputs take their default from it.',
      inputSchema: {
        type: 'object',
        properties: {
          key: { type: 'string', description: 'Only this top-level key, e.g. "button" (optional)' },
        },
      },
    },
    {
      name: 'get_migration_guide',
      description:
        'Get the ShipUI migration guide (MIGRATION.md), optionally only the sections that apply when upgrading from a version.',
      inputSchema: {
        type: 'object',
        properties: {
          fromVersion: { type: 'string', description: 'The version you are upgrading from, e.g. "0.25.3" (optional)' },
        },
      },
    },
    {
      name: 'get_setup_instructions',
      description: 'Get step-by-step setup and installation instructions for ShipUI in an Angular 19+ project',
      inputSchema: {
        type: 'object',
        properties: {},
      },
    },
    {
      name: 'get_design_tokens',
      description:
        'Get a comprehensive guide on ShipUI design tokens including Radix 1-12 colors, typography, shapes, and utility classes',
      inputSchema: {
        type: 'object',
        properties: {},
      },
    },
    {
      name: 'get_css_variable_abbreviations',
      description:
        'Get the complete cheat sheet for minified CSS variables and abbreviations used in ShipUI components (e.g. --btn-px, --sheet-bg-h)',
      inputSchema: {
        type: 'object',
        properties: {},
      },
    },
    {
      name: 'search_icons',
      description:
        'Find Phosphor icon names for <sh-icon>, so you never guess one. Matches icon names, Phosphor aliases and common UI words (delete → trash, settings → gear, close → x, search → magnifying-glass), with small typos. Returns the best matches first, each with the exact <sh-icon> markup in the requested weight.',
      inputSchema: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'What the icon shows or does, e.g. "delete", "user settings", "arrow left"',
          },
          limit: { type: 'number', description: 'Maximum results (default 10, max 50)' },
          weight: {
            type: 'string',
            enum: [...ICON_WEIGHTS],
            description: 'Weight for the returned markup (default regular): heart, heart-bold, heart-fill, …',
          },
        },
        required: ['query'],
      },
    },
    {
      name: 'get_icon_guide',
      description:
        'Get the setup and usage instructions for icons: <sh-icon> syntax, weights, and the ship-fg CLI that subsets Phosphor into an icon font. Use search_icons to find names.',
      inputSchema: {
        type: 'object',
        properties: {},
      },
    },
  ];
  return { tools: tools.map((t) => ({ ...t, annotations: { readOnlyHint: true, openWorldHint: false } })) };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const components = loadData();
  const { name, arguments: args } = request.params;

  if (name === 'search_components') {
    const {
      query,
      limit,
      kind,
      package: pkg,
    } = args as { query: string; limit?: number; kind?: string; package?: string };
    const hits = searchComponents(query ?? '', { limit, kind, package: pkg });
    return json(
      hits.map((h) => ({
        selector: h.component.selector,
        name: h.component.name,
        kind: h.component.kind,
        package: h.component.package,
        description: h.component.description?.split('\n')[0],
        score: Math.round(h.score),
        matchedOn: h.matchedOn,
      }))
    );
  }

  if (name === 'search_icons') {
    const { query, limit, weight } = args as { query: string; limit?: number; weight?: string };
    const icons = loadIcons(path.dirname(DATA_FILE));
    if (!icons) return { isError: true, content: [{ type: 'text', text: 'Icon data (icons.json) not found.' }] };
    if (weight && !(ICON_WEIGHTS as readonly string[]).includes(weight)) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Unknown weight "${weight}". Use one of ${ICON_WEIGHTS.join(', ')}.` }],
      };
    }
    if (!query?.trim())
      return { isError: true, content: [{ type: 'text', text: 'Pass what the icon shows in "query".' }] };
    const { hits } = searchIcons(icons, query, { limit, weight });
    if (!hits.length) {
      return text(
        `No Phosphor icon matches "${query}". Try one plain word for what it shows (e.g. "trash", "gear", "arrow").`
      );
    }
    return json(hits);
  }

  if (name === 'get_component_details') {
    const { selector, sections } = args as { selector: string; sections?: Section[] };
    const component = findComponent(selector ?? '');
    if (!component) return notFound(selector);
    const wanted = sections?.filter((s) => (SECTIONS as readonly string[]).includes(s));
    return json(componentDetails(component, wanted?.length ? wanted : SECTIONS));
  }

  if (name === 'validate_template') {
    const { html, ts } = args as { html: string; ts?: string };
    if (!html?.trim()) return { isError: true, content: [{ type: 'text', text: 'Pass the template in "html".' }] };
    const report = validateTemplate(html, components, { ts, icons: loadIcons(path.dirname(DATA_FILE)) });
    const summary = report.valid
      ? `No errors${report.warnings.length ? `, ${report.warnings.length} warning(s)` : ''}.`
      : `${report.errors.length} error(s), ${report.warnings.length} warning(s).`;
    const body = formatReport(report);
    const imports = report.used.length
      ? `\n\nShipUI used: ${report.used.map((u) => `${u.name} (${u.package})`).join(', ')}`
      : '';
    return text(`${summary}${body ? `\n\n${body}` : ''}${imports}`);
  }

  if (name === 'get_component_examples') {
    const { selector, name: exampleName } = args as { selector: string; name?: string };
    const component = findComponent(selector ?? '');
    if (!component) return notFound(selector);
    const examples = withExamples(component).examples;
    if (!examples.length) return text(`${component.selector} has no docs examples.`);
    if (exampleName) {
      const ex = examples.find((e) => e.name === exampleName) ?? examples.find((e) => e.name.includes(exampleName));
      if (!ex) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `No example "${exampleName}" for ${component.selector}. Available: ${examples.map((e) => e.name).join(', ')}`,
            },
          ],
        };
      }
      return json(ex);
    }
    return json(examples);
  }

  if (name === 'list_components') {
    const { kind, package: pkg } = (args ?? {}) as { kind?: string; package?: string };
    const groups = new Map<string, string[]>();
    for (const c of components) {
      if (c.selector === 'global-variables' || c.selector === 'sheet-variables') continue;
      if (kind && c.kind !== kind) continue;
      const group = c.package ?? '@ship-ui/core';
      if (pkg && !group.includes(pkg)) continue;
      if (!groups.has(group)) groups.set(group, []);
      const summary = c.description?.split('\n')[0];
      groups.get(group)!.push(`- \`${c.selector}\` ${c.name} (${c.kind})${summary ? `: ${summary}` : ''}`);
    }
    const body = [...groups]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([group, lines]) => `## ${group}\n${lines.join('\n')}`)
      .join('\n\n');
    return text(body || 'No components match.');
  }

  if (name === 'search_css_variables') {
    const { query, component: comp, limit } = (args ?? {}) as { query?: string; component?: string; limit?: number };
    let scope = components;
    if (comp) {
      const alias: Record<string, string> = {
        global: 'global-variables',
        tokens: 'global-variables',
        sheet: 'sheet-variables',
      };
      const found = findComponent(alias[comp.toLowerCase()] ?? comp);
      if (!found) return notFound(comp);
      scope = [found];
    }
    const words = tokens(query ?? '');
    const aliases: Record<string, string[]> = {
      radius: ['br', 'shape'],
      padding: ['p', 'px', 'py', 'pad'],
      spacing: ['space', 'gap', 'pad'],
      shadow: ['bs', 'box-shadow'],
      background: ['bg'],
      color: ['c', 'color'],
      border: ['b', 'bc', 'bw', 'border'],
      hover: ['h'],
      width: ['w'],
      height: ['h'],
      font: ['f', 'font'],
    };
    const matches = (v: string) => {
      if (!words.length) return true;
      const parts = v.slice(2).split('-');
      return words.every(
        (w) => v.includes(w) || (aliases[w] ?? []).some((a) => parts.includes(a) || v.includes(`-${a}-`))
      );
    };
    const rows = scope.flatMap((c) =>
      c.cssVariables
        .filter((v) => matches(v.name.toLowerCase()))
        .map((v) => ({ component: c.selector, name: v.name, defaultValue: v.defaultValue }))
    );
    const max = Math.max(1, Math.min(limit ?? 50, 500));
    return json({ total: rows.length, results: rows.slice(0, max) });
  }

  if (name === 'get_ship_config') {
    const config = loadConfig();
    if (!config) return { isError: true, content: [{ type: 'text', text: 'ShipConfig data not found.' }] };
    const { key } = (args ?? {}) as { key?: string };
    const keys = key ? config.keys.filter((k) => k.name.toLowerCase() === key.toLowerCase()) : config.keys;
    if (key && !keys.length) {
      return {
        isError: true,
        content: [
          { type: 'text', text: `ShipConfig has no key "${key}". Keys: ${config.keys.map((k) => k.name).join(', ')}` },
        ],
      };
    }
    const usedTypes = new Set(keys.map((k) => k.type.replace(/[^\w]/g, '')));
    const interfaces = Object.fromEntries(
      Object.entries(config.interfaces).filter(([n]) => n !== 'ShipConfig' && usedTypes.has(n))
    );
    return json({
      usage:
        "Provide it once at bootstrap: `providers: [{ provide: SHIP_CONFIG, useValue: { button: { variant: 'raised' } } }]` (import SHIP_CONFIG from '@ship-ui/core'). Component inputs left unset fall back to the key listed in usedBy.",
      source: config.file,
      keys,
      interfaces,
    });
  }

  if (name === 'get_migration_guide') {
    const sections = migrationSections();
    if (!sections) return { isError: true, content: [{ type: 'text', text: 'MIGRATION.md not found.' }] };
    const { fromVersion } = (args ?? {}) as { fromVersion?: string };
    const from = fromVersion?.match(/\d+\.\d+\.\d+/)?.[0];
    if (fromVersion && !from)
      return { isError: true, content: [{ type: 'text', text: `"${fromVersion}" is not a version like 0.25.3.` }] };
    const picked = from
      ? sections.filter((s) => s.version === 'unreleased' || (s.version && compareVersions(s.version, from) > 0))
      : sections;
    const header = from
      ? `# Migrating from ${from} to ${PACKAGE_VERSION}\n\n${picked.length ? '' : 'No versioned migration notes apply.\n'}`
      : `# ShipUI migration guide (current version ${PACKAGE_VERSION})\n\n`;
    return text(header + picked.map((s) => s.body.trim()).join('\n\n'));
  }

  if (name === 'get_setup_instructions') {
    return {
      content: [
        {
          type: 'text',
          text: `# ShipUI Setup & Installation Guide

To integrate ShipUI in your Angular project, you must be using Angular 19 or newer. Follow these steps:

## 1. Install Package
\`\`\`bash
npm i -S @ship-ui/core
\`\`\`

## 2. Import Global Styles
Add this import at the top of your \`src/styles.scss\` (or main styles file):
\`\`\`scss
@use '@ship-ui/core/styles';
\`\`\`

## 3. Configure Assets in angular.json
To enable bundling of default ShipUI fonts and assets, add the assets glob pattern to your project's assets array under \`architect.build.options.assets\` and \`architect.serve.options.assets\`:
\`\`\`json
"assets": [
  "src/assets",
  {
    "glob": "**/*",
    "input": "./node_modules/@ship-ui/core/assets",
    "output": "./ship-ui-assets/"
  }
]
\`\`\`

## 4. Setup Icon Font CLI
Add scripts to \`package.json\` for compilation and watching of the custom Phosphor icon font:
\`\`\`json
"scripts": {
  "gen:font": "ship-fg --src='./src' --out='./src/assets' --rootPath='./'",
  "watch:font": "ship-fg --src='./src' --out='./src/assets' --rootPath='./' --watch",
  "start": "npm run watch:font & ng serve",
  "build": "npm run gen:font & ng build"
}
\`\`\`

Add the generated sheet link inside your \`<head>\` tag in \`index.html\`:
\`\`\`html
<link rel="stylesheet" href="/ship.css" />
\`\`\``,
        },
      ],
    };
  }

  if (name === 'get_design_tokens') {
    return {
      content: [
        {
          type: 'text',
          text: `# ShipUI Design Tokens Guide

ShipUI implements a cohesive, highly customizable design system based on modern CSS properties.

## 1. HSL Color Scale (Radix 1-12 aligned)
ShipUI uses semantic scales from 1 (lightest background / darkest shadow) to 12 (darkest text / solid foreground).
Available palettes: \`--primary-\`, \`--accent-\`, \`--warn-\`, \`--error-\`, \`--success-\`, \`--base-\`.

Example Color CSS Variables:
- \`--primary-1\`: Base app background
- \`--primary-2\`: Subtle background
- \`--primary-3\`: UI element background
- \`--primary-4\`: Hover state background
- \`--primary-5\`: Active state background
- \`--primary-8\`: Brand primary color / solid border
- \`--primary-9\`: Brand hover primary color
- \`--primary-12\`: High contrast text

We also provide gradient scales for backgrounds:
- \`--primary-g2\` / \`--primary-g3\`
- \`--accent-g2\` / \`--accent-g3\`
- \`--warn-g2\` / \`--warn-g3\`
- \`--error-g2\` / \`--error-g3\`
- \`--success-g2\` / \`--success-g3\`
- \`--base-g2\` / \`--base-g3\` / \`--base-g6\` / \`--base-g7\`

Each palette also has a contrast text colour, \`--<palette>-c8\` (text on a \`-8\` fill), and \`--light-text\` / \`--dark-text\` are the fixed contrast colours.

Inside a component, the \`color\` input (\`primary\`, \`accent\`, …) maps the chosen palette onto the current-colour scale \`--c-1\` … \`--c-12\`, \`--c-g2\` / \`--c-g3\` and \`--c-c8\`. Read those in custom styles that should follow the component's colour, with a base fallback: \`var(--c-8, var(--base-12))\`.

## 2. Typography Scale
Custom typography definitions utilizing \`Inter Tight\`:
- \`--display-10\` to \`--display-50\` (Large hero titles)
- \`--title-10\` to \`--title-30B\` (Section headers)
- \`--paragraph-10\` to \`--paragraph-40B\` (Body, labels, and micro-copy)
- \`--code-10\` to \`--code-30\` (Monospace text)

Usage Example:
\`\`\`css
.card-title {
  font: var(--title-30B);
}
\`\`\`

## 3. Shape Scale
Used for rounded borders, scaling using \`--shape-scale\` multiplier (default is \`1\`):
- \`--shape-1\`: 4px border-radius
- \`--shape-2\`: 8px border-radius
- \`--shape-3\`: 12px border-radius
- \`--shape-4\`: 16px border-radius
- \`--shape-5\`: 20px border-radius

## 4. Shadows & Borders
- Shadows: \`--box-shadow-10\` to \`--box-shadow-60\`.
- Borders: \`--border-10\` (thin base color border), \`--border-20\` (medium base color border).

## 5. Global CSS Helper Classes
- \`.spacer\`: Flex-grow spacer helper (\`flex: 1 0;\`).
- \`.sh-primary\`, \`.sh-accent\`, \`.sh-warn\`, \`.sh-error\`, \`.sh-success\`: Semantic text color helpers.

## 6. Spacing
- \`--space-1\` … \`--space-8\`: fixed steps (4px … 64px).
- \`--pad-y-1\` … \`--pad-y-8\` / \`--pad-x-1\` … \`--pad-x-8\`: padding tiers that follow the density knobs \`--pad-y\` / \`--pad-x\` (ShipConfig \`paddingY\` / \`paddingX\`).
- \`--gap-y-1\` … \`--gap-y-8\` / \`--gap-x-1\` … \`--gap-x-8\`: gap tiers on the same knobs (row gaps / column gaps).

## 7. Full token list
Generated from \`styles/core/core/variables.scss\`; values are the compiled defaults (palette values shown for the default theme colours).

${globalTokenList(components)}`,
        },
      ],
    };
  }

  if (name === 'get_css_variable_abbreviations') {
    return {
      content: [
        {
          type: 'text',
          text: `# CSS Variables Abbreviations Guide

ShipUI minifies all component CSS variables to reduce production bundle size without framework specific parsers.
Variables follow the structural pattern: \`--[component]-[style]-[state]\`.
For example, \`--btn-o-a\` represents \`[button]-[opacity]-[active]\` and \`--sheet-bg-h\` \`[sheet]-[background]-[hover]\`.

Colours are not per component: buttons, chips, cards and other surfaces read the shared sheet skin (\`--sheet-c\`, \`--sheet-bg\`, \`--sheet-bc\`, \`--sheet-s\`, \`--sheet-ic\`; see the \`sheet-variables\` entry), and form controls read the form-field tokens (\`--ff-*\`). Component prefixes cover sizing, spacing and the parts specific to that component.

## Component Prefix Identifiers
Generated from each component's stylesheet (use get_component_details for its full variable list):
${componentPrefixList(components)}

## Style Property Infixes
- \`bs\` : box-shadow
- \`bg\` : background-color
- \`c\`  : color (text)
- \`br\` : border-radius
- \`bw\` : border-width
- \`b\`  : border
- \`s\`  : shape
- \`si\` : size
- \`ih\` : icon-height
- \`iw\` : icon-width
- \`ic\` : icon-color
- \`ir\` : icon-rotate
- \`h\`  : height
- \`mh\` : max-height
- \`mih\`: min-height
- \`w\`  : width
- \`mw\` : max-width
- \`miw\`: min-width
- \`f\`  : font
- \`d\`  : display
- \`o\`  : opacity
- \`ad\` : animation-duration

## State Suffixes
- \`h\` : hover
- \`a\` : active
- \`d\` : disabled
- \`s\` : selected

## Example Usage
To restyle one button's surface and size, override the sheet and button tokens on it:
\`\`\`css
.my-custom-button {
  --sheet-c: var(--accent-12);
  --sheet-bg: var(--accent-3);
  --sheet-bg-h: var(--accent-4);
  --btn-px: var(--pad-x-5);
}
\`\`\``,
        },
      ],
    };
  }

  if (name === 'get_icon_guide') {
    return {
      content: [
        {
          type: 'text',
          text: `# ShipUI Icons

ShipUI icons are Phosphor Icons (${loadIcons(path.dirname(DATA_FILE))?.phosphor ?? '2.x'}) drawn from an icon font. The \`ship-fg\` CLI scans your templates and builds a font holding only the icons you use.

## 1. Find the name
Call **search_icons** with what the icon shows ("delete", "settings", "arrow left"). It returns real Phosphor names and the exact markup. Don't guess names: an unknown name is left out of the font and renders nothing. \`validate_template\` and \`ship-lint\` warn about unknown static names.

## 2. Syntax
Put the name as the text of \`<sh-icon>\` (it is a font ligature):
\`\`\`html
<sh-icon>heart</sh-icon>
<sh-icon color="primary" size="large">gear</sh-icon>
\`\`\`
Import \`ShipIcon\` from '@ship-ui/core'. \`<sh-icon>\` is \`aria-hidden\`: give an icon-only button an \`aria-label\`.

## 3. Weights
Suffix the name with a weight; no suffix is regular:
- \`heart\` (regular), \`heart-thin\`, \`heart-light\`, \`heart-bold\`, \`heart-fill\`, \`heart-duotone\`

\`x\` has no regular glyph: use \`x-bold\` (or another weight).

## 4. Dynamic names
ship-fg finds names in \`<sh-icon>name</sh-icon>\` and \`icon="name"\` in templates. For a name chosen at runtime (\`<sh-icon>{{ icon() }}</sh-icon>\`), mention every possible value somewhere ship-fg scans, e.g. \`'shicon:arrow-up'\` strings in a .ts file, so they make it into the font.

## 5. CLI subsetter (ship-fg)
\`\`\`bash
ship-fg --src=./src --out=./public --rootPath=/ --watch -- ng serve
\`\`\`
- \`--src\`: directory to scan (\`.html\` and \`.ts\`).
- \`--out\`: directory for the generated font and CSS.
- \`--rootPath\`: URL root the font is served from (e.g. \`/\`).
- \`--watch\`: regenerate on changes; a command after the options (e.g. \`ng serve\`) runs alongside and stops with it.`,
        },
      ],
    };
  }

  throw new Error(`Tool ${name} not found`);
});

/**
 * Prompts: Code generation helper, setup, themes, and layouts
 */
server.setRequestHandler(ListPromptsRequestSchema, async () => {
  return {
    prompts: [
      {
        name: 'use_component',
        description: 'Generate code for using a specific ShipUI component',
        arguments: [
          {
            name: 'selector',
            description: 'The selector of the component to use',
            required: true,
          },
          {
            name: 'context',
            description: 'What are you trying to build?',
            required: false,
          },
        ],
      },
      {
        name: 'setup_project',
        description: 'Get interactive setup instructions tailored to your workspace layout',
        arguments: [
          {
            name: 'projectType',
            description: 'e.g., Standard Angular App, Nx Workspace (optional)',
            required: false,
          },
          {
            name: 'stylesFormat',
            description: 'e.g., scss, css, sass (optional)',
            required: false,
          },
        ],
      },
      {
        name: 'customize_theme',
        description: 'Generate custom CSS overrides or themes for ShipUI (colors, typography, radii)',
        arguments: [
          {
            name: 'brandColor',
            description: 'The hex or HSL value of your brand color (optional)',
            required: false,
          },
          {
            name: 'themeMode',
            description: 'light, dark, or both (optional)',
            required: false,
          },
        ],
      },
      {
        name: 'implement_layout',
        description:
          'Get the rules and component recipe for page layouts (dashboards, settings, detail pages) using @ship-ui/core/ship-layout',
        arguments: [
          {
            name: 'layoutType',
            description: 'e.g., sidebar layout dashboard, header/footer dashboard, grid gallery (optional)',
            required: false,
          },
        ],
      },
      {
        name: 'implement_website',
        description:
          'Get the rules and block recipe for website pages (landing, pricing, about, blog) using @ship-ui/core/ship-block',
        arguments: [
          {
            name: 'pageType',
            description: 'e.g., SaaS landing page, pricing page, company page (optional)',
            required: false,
          },
        ],
      },
    ],
  };
});

server.setRequestHandler(GetPromptRequestSchema, async (request) => {
  const components = loadData();
  const { name, arguments: args } = request.params;

  if (name === 'use_component') {
    const selector = args?.selector ?? '';
    const context = args?.context || 'a new feature';
    const component = findComponent(selector);

    if (!component) {
      throw new Error(`Component ${selector} not found`);
    }

    const example = withExamples(component).examples[0] || {
      html: '<!-- No example available -->',
      ts: '// No example available',
    };

    return {
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `I want to use the ${component.name} ${component.kind ?? 'component'} (${component.selector}) in ${context}.
Here are the component details:

Import:
\`import { ${component.name} } from '${component.package ?? '@ship-ui/core'}';\`

Description:
${component.description || 'No description available'}
${component.usage ? `\nUsage notes:\n${component.usage}\n` : ''}
Keywords:
${component.keywords?.join(', ') || 'None'}

Inputs:
${component.inputs
  .map(
    (i) =>
      `- ${i.name} (${i.type})${i.defaultValue ? ` (default: ${i.defaultValue})` : ''}${
        i.options ? ` [options: ${i.options.join(', ')}]` : ''
      }${i.description ? `: ${i.description}` : ''}`
  )
  .join('\n')}

Outputs:
${component.outputs.map((o) => `- ${o.name} (${o.type})${o.description ? `: ${o.description}` : ''}`).join('\n')}

CSS Variables:
${component.cssVariables.map((v) => `- ${v.name}${v.defaultValue ? ` (default: ${v.defaultValue})` : ''}`).join('\n')}

Methods:
${
  component.methods
    ?.map((m) => `- ${m.name}(${m.parameters}): ${m.returnType}${m.description ? `: ${m.description}` : ''}`)
    .join('\n') || 'None'
}

Example HTML:
\`\`\`html
${example.html}
\`\`\`

Example TS:
\`\`\`typescript
${example.ts}
\`\`\`

Please help me implement this in my project.`,
          },
        },
      ],
    };
  }

  if (name === 'setup_project') {
    const projectType = args?.projectType || 'Standard Angular App';
    const stylesFormat = args?.stylesFormat || 'scss';

    return {
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `I want to integrate ShipUI in my ${projectType} project. I'm using ${stylesFormat} for styles. Please guide me through a full customized setup. Include installation commands, asset configuration in angular.json, global imports, CLI watchers for custom phosphor icons, and how to verify everything is working.`,
          },
        },
      ],
    };
  }

  if (name === 'customize_theme') {
    const brandColor = args?.brandColor || 'hsl(217, 91%, 60%)';
    const themeMode = args?.themeMode || 'both';

    return {
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `I want to customize the ShipUI design system theme. My target brand color is: ${brandColor}. I want to support ${themeMode} color mode(s). Please help me generate custom Radix-like 1-12 HSL scale overrides, custom theme utility rules, light-dark() CSS properties, and custom border/shape or shadow overrides. Ensure all generated classes correctly override ShipUI base styles.`,
          },
        },
      ],
    };
  }

  if (name === 'implement_layout') {
    const layoutType = args?.layoutType || 'sidebar layout dashboard';

    return {
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `I want to build a ${layoutType} with ShipUI. Use the layout components from '@ship-ui/core/ship-layout' for the page structure (call get_component_details for each one you use), and plain CSS for everything inside them.

Rules:
- Layout components are slot based: put the parts in and they arrange them. \`<sh-lo-page>\` takes \`nav\` (breadcrumbs), \`h1\`, \`p\`, buttons marked \`actions\`, \`sh-tabs\`, the content, and an element marked \`aside\`. \`<sh-lo-section>\` takes \`h2\`, \`p\`, \`actions\`, then content. \`<sh-lo-setting>\` takes \`label\`, \`p\`, then the control. \`<sh-lo-empty-state>\` takes \`sh-icon\`, \`h3\`, \`p\`, buttons. \`<sh-lo-toolbar>\` is a Gmail-style action bar: icon-only \`button shButton\`s (one \`sh-icon\` each, \`shTooltip\` for the label) grouped with \`sh-divider\`s, an optional \`sh-checkbox label="Select all"\`/\`sh-menu\` (give its icon-only trigger a \`shTooltip\`) at the start, and count/pagination marked \`end\`; the toolbar makes the buttons flat and square, so don't set variant/noBg on them. \`<sh-lo-stat>\` takes \`sh-icon\`, \`p\` (label), \`h3\` (value), \`sh-chip\` (delta), \`sh-chart-sparkline\`; put stats in a CSS grid. \`<sh-lo-details>\` takes \`h3\`, \`actions\` and \`sh-lo-detail\` rows (\`dt\` + value). \`<sh-lo-timeline>\` takes \`sh-lo-timeline-item\`s (\`sh-avatar\`/\`sh-icon\`, \`b\`, \`time\`, \`p\`).
- The layout owns the outer rhythm (page padding, gaps between sections, header spacing): never add margins to slotted parts, and never wrap them in extra divs.
- Inside your own content write normal CSS (flex/grid) and use the gap tiers for gaps, \`var(--gap-y-1)\` … \`var(--gap-y-8)\` between stacked items and \`var(--gap-x-1)\` … \`var(--gap-x-8)\` between items side by side (4px … 64px at the default density, they follow \`--pad-y\` / \`--pad-x\`), and the padding tiers \`var(--pad-y-N)\` / \`var(--pad-x-N)\` for padding — no other pixel values. Override a layout's rhythm through its variables (\`--page-gap\`, \`--section-gap\`, …) rather than restyling it.
- Every layout takes \`variant="type-b" | "type-c"\` (see get_component_details); a project default is set in ShipConfig, e.g. \`{ layoutSection: { variant: 'type-b' } }\`, so omit \`variant\` unless the page needs a specific one.
- \`<sh-lo-page size="small">\` for forms and settings, default for most pages, \`large\` for dense dashboards. Settings pages are \`sh-lo-page size="small"\` → \`sh-lo-section\`s → \`sh-card\` containing \`sh-lo-setting\`s.
- App chrome (sidebar navigation) is \`<sh-sidenav>\`; the \`<sh-lo-page>\` goes in its main content.`,
          },
        },
      ],
    };
  }

  if (name === 'implement_website') {
    const pageType = args?.pageType || 'SaaS landing page';

    return {
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `I want to build a ${pageType} with ShipUI. Compose it from the website blocks in '@ship-ui/core/ship-block' (call get_component_details for each one you use), stacked one after another, and plain CSS only for content inside them.

Rules:
- Blocks are slot based. Section blocks share one header: an element marked \`eyebrow\` (or an \`sh-chip\`), an \`h2\`, a \`p\` and buttons marked \`actions\`, then their items: \`<sh-bl-features>\` → \`sh-bl-feature\` (\`sh-icon\`, \`h3\`, \`p\`), \`<sh-bl-steps>\` → \`sh-bl-step\`, \`<sh-bl-stats>\` → \`sh-bl-stat\` (\`b\` value, \`p\` label), \`<sh-bl-testimonials>\` → \`sh-bl-testimonial\` (\`blockquote\`, \`sh-avatar\`, \`b\` name, \`span\` role), \`<sh-bl-pricing>\` → \`sh-bl-pricing-tier\` (\`h3\`, \`p\`, \`[price]\`, \`ul\`, a button; \`featured\` on one), \`<sh-bl-faq>\` → native \`details\`/\`summary\`, \`<sh-bl-team>\` → \`sh-bl-member\`, \`<sh-bl-posts>\` → \`sh-bl-post\` (\`img\`, \`time\`, \`h3 > a\`, \`p\`).
- \`<sh-bl-hero>\` takes \`eyebrow\`, \`h1\` (wrap accent words in \`em\`), \`p\`, buttons, \`small\` and an \`img\`. \`<sh-bl-split>\` takes \`h2\`, \`p\`, a \`ul\` of benefits, buttons and an \`img\` (class \`reverse\` flips it). \`<sh-bl-cta>\`, \`<sh-bl-newsletter>\` (a \`form\` with an \`sh-form-field\` and a button), \`<sh-bl-contact>\` (a \`ul\` of \`sh-icon\` rows and a \`form\`) and \`<sh-bl-logos>\` (a caption \`p\` and \`span logo\` marks) work the same way.
- Site chrome: \`<sh-bl-banner dismissible>\` on top, \`<sh-bl-header>\` inside a \`<header>\` (\`a logo\`, a \`nav\` of links with \`aria-current="page"\` on the current one, buttons marked \`actions\`; it collapses into a menu by itself), the blocks inside \`<main>\`, and \`<sh-bl-footer>\` inside a \`<footer>\` (\`a logo\`, \`p\`, one \`nav\` per link column with an \`h3\`, \`small\` legal, \`div social\`).
- Blocks own their outer rhythm and max width (\`--block-mw\`, \`--block-py\`, \`--block-px\`) and reflow at their own width with container queries: never add margins or media queries around them.
- Every block takes \`variant="type-b" | "type-c"\`; accent blocks also take \`color\`. Alternate variants down the page for rhythm (e.g. a \`type-b\` split hero, a \`type-c\` stats band, a \`type-b\` solid CTA). A project default goes in ShipConfig, e.g. \`{ blockHeader: { variant: 'type-c' } }\`.`,
          },
        },
      ],
    };
  }

  throw new Error(`Prompt ${name} not found`);
});

const cli = parseCliArgs(process.argv.slice(2));
if (cli.http) {
  await startHttpServer(createServer, { port: cli.port, host: cli.host, version: PACKAGE_VERSION });
} else {
  await createServer().connect(new StdioServerTransport());
  console.error('ShipUI MCP Server running on stdio');
}
