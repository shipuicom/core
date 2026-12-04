/**
 * Checks an Angular template against the ShipUI component data (assets/mcp/components.json):
 * unknown `sh-*` elements and `sh*` directives, unknown or removed inputs, values outside an
 * input's options, missing required inputs, two-way bindings without a change output, and
 * (given the component's TypeScript) ShipUI classes missing from `imports`. Given the icon data
 * (assets/mcp/icons.json), it also warns about static `<sh-icon>` names Phosphor doesn't have.
 *
 * Shared by the MCP `validate_template` tool and the `ship-lint` CLI. No dependencies.
 */
import { ALL_RULES } from '../migrations/index';

export interface TemplateComponent {
  name: string;
  selector: string;
  selectorAliases?: string[];
  package?: string;
  kind?: 'component' | 'directive' | 'service';
  slots?: string[];
  markers?: string[];
  inputs: { name: string; options?: string[]; required?: boolean; twoWay?: boolean }[];
  outputs: { name: string }[];
}

/** The shape of assets/mcp/icons.json. */
export interface IconSet {
  /** `@phosphor-icons/web` version the names come from. */
  phosphor?: string;
  /** Suffixes `<sh-icon>` accepts after a name (`bold` → `heart-bold`); no suffix is the regular weight. */
  weights: string[];
  /** Canonical name → Phosphor alias names. */
  icons: Record<string, string[]>;
  /** Common UI word → icons that show it, best first. */
  synonyms?: Record<string, string[]>;
  /** Names with no regular-weight glyph; they need a weight suffix. */
  noRegular?: string[];
}

export interface TemplateIssue {
  severity: 'error' | 'warning';
  line: number;
  element: string;
  attribute?: string;
  message: string;
}

export interface TemplateReport {
  valid: boolean;
  errors: TemplateIssue[];
  warnings: TemplateIssue[];
  /** ShipUI entries the template uses, with the import to add. */
  used: { selector: string; name: string; package?: string }[];
}

interface ParsedSelector {
  element?: string;
  attrs: string[];
}

interface Index {
  entries: { component: TemplateComponent; selectors: ParsedSelector[] }[];
  shTags: Set<string>;
  /** Attribute names used by any selector or slot (lowercase): directive markers and projection targets. */
  markerAttrs: Set<string>;
  /** `sh*` names a directive selector or input uses, in their own case: `shButton`, `shSortableAxis`. */
  shNames: Set<string>;
}

const indexCache = new WeakMap<TemplateComponent[], Index>();

function parseSelector(sel: string): ParsedSelector | undefined {
  const s = sel.trim();
  if (!s || s.includes(':') || s.includes(' ')) return undefined;
  const m = s.match(/^([a-zA-Z][\w-]*)?((?:\[[^\]]+\])*)$/);
  if (!m) return undefined;
  const attrs = [...(m[2] ?? '').matchAll(/\[([^\]=]+)(?:=[^\]]*)?\]/g)].map((a) => a[1]!);
  return { element: m[1]?.toLowerCase(), attrs };
}

function buildIndex(components: TemplateComponent[]): Index {
  const cached = indexCache.get(components);
  if (cached) return cached;
  const entries: Index['entries'] = [];
  const shTags = new Set<string>();
  const markerAttrs = new Set<string>();
  const shNames = new Set<string>();
  for (const c of components) {
    if (c.kind === 'service') continue;
    const selectors = [c.selector, ...(c.selectorAliases ?? [])]
      .flatMap((s) => s.split(','))
      .map(parseSelector)
      .filter((s): s is ParsedSelector => !!s);
    if (!selectors.length) continue;
    entries.push({ component: c, selectors });
    for (const s of selectors) {
      if (s.element?.startsWith('sh-')) shTags.add(s.element);
      for (const a of s.attrs) {
        markerAttrs.add(a.toLowerCase());
        if (/^sh[A-Z]/.test(a)) shNames.add(a);
      }
    }
    for (const i of c.inputs) if (/^sh[A-Z]/.test(i.name)) shNames.add(i.name);
    for (const m of c.markers ?? []) markerAttrs.add(m.toLowerCase());
    for (const slot of c.slots ?? []) {
      for (const a of slot.matchAll(/\[([\w-]+)/g)) markerAttrs.add(a[1]!.toLowerCase());
    }
  }
  const index = { entries, shTags, markerAttrs, shNames };
  indexCache.set(components, index);
  return index;
}

// --- Template scanning --------------------------------------------------------

interface Attr {
  raw: string;
  kind: 'plain' | 'prop' | 'twoWay' | 'event' | 'skip';
  name: string;
  value?: string;
}
interface Tag {
  name: string;
  line: number;
  attrs: Attr[];
}

/** Blanks comments and `{{ }}` interpolations, keeping offsets and newlines. */
function blank(html: string): string {
  const keepLines = (s: string) => s.replace(/[^\n]/g, ' ');
  return html.replace(/<!--[\s\S]*?-->/g, keepLines).replace(/\{\{[\s\S]*?\}\}/g, keepLines);
}

function classify(raw: string): Pick<Attr, 'kind' | 'name'> {
  if (/^[#*@]|^let-|^i18n/.test(raw)) return { kind: 'skip', name: raw };
  let m = raw.match(/^\[\((.+)\)\]$/) ?? raw.match(/^bindon-(.+)$/);
  if (m) return { kind: 'twoWay', name: m[1]! };
  m = raw.match(/^\[(.+)\]$/) ?? raw.match(/^bind-(.+)$/);
  if (m) return m[1]!.includes('.') ? { kind: 'skip', name: m[1]! } : { kind: 'prop', name: m[1]! };
  m = raw.match(/^\((.+)\)$/) ?? raw.match(/^on-(.+)$/);
  if (m) return { kind: 'event', name: m[1]! };
  return { kind: 'plain', name: raw };
}

function scanTags(source: string): Tag[] {
  const html = blank(source);
  const tags: Tag[] = [];
  const lineStarts = [0];
  for (let i = 0; i < html.length; i++) if (html[i] === '\n') lineStarts.push(i + 1);
  const lineOf = (pos: number) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid]! <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };

  const open = /<([a-zA-Z][\w-]*)/g;
  let m: RegExpExecArray | null;
  while ((m = open.exec(html))) {
    const tag: Tag = { name: m[1]!.toLowerCase(), line: lineOf(m.index), attrs: [] };
    let i = open.lastIndex;
    while (i < html.length) {
      while (i < html.length && /\s/.test(html[i]!)) i++;
      if (html[i] === '>' || (html[i] === '/' && html[i + 1] === '>')) break;
      if (html[i] === '/') {
        i++;
        continue;
      }
      const start = i;
      while (i < html.length && !/[\s=>]/.test(html[i]!) && !(html[i] === '/' && html[i + 1] === '>')) i++;
      const raw = html.slice(start, i);
      let value: string | undefined;
      let j = i;
      while (j < html.length && /\s/.test(html[j]!)) j++;
      if (html[j] === '=') {
        j++;
        while (j < html.length && /\s/.test(html[j]!)) j++;
        const q = html[j];
        if (q === '"' || q === "'") {
          const end = html.indexOf(q, j + 1);
          value = source.slice(j + 1, end < 0 ? html.length : end);
          j = end < 0 ? html.length : end + 1;
        } else {
          const vs = j;
          while (j < html.length && !/[\s>]/.test(html[j]!)) j++;
          value = source.slice(vs, j);
        }
        i = j;
      }
      if (raw) tag.attrs.push({ raw, value, ...classify(raw) });
      if (i === start) i++;
    }
    open.lastIndex = i;
    tags.push(tag);
  }
  return tags;
}

// --- Rules ---------------------------------------------------------------------

const GLOBAL_ATTRS = new Set([
  'id',
  'class',
  'style',
  'title',
  'role',
  'tabindex',
  'hidden',
  'lang',
  'dir',
  'slot',
  'part',
  'inert',
  'draggable',
  'contenteditable',
  'spellcheck',
  'translate',
  'autofocus',
  'popover',
  'name',
  'value',
  'type',
  'disabled',
  'readonly',
  'placeholder',
  'href',
  'target',
  'rel',
  'for',
  'form',
  'ngskiphydration',
  'ngnonbindable',
  'ngprojectas',
]);
const DOM_PROPS = new Set([
  'id',
  'class',
  'style',
  'hidden',
  'title',
  'tabIndex',
  'tabindex',
  'innerHTML',
  'innerText',
  'textContent',
  'className',
  'disabled',
  'value',
  'checked',
  'name',
  'type',
  'href',
  'src',
  'alt',
  'placeholder',
  'role',
]);
const DOM_EVENTS = new Set([
  'click',
  'dblclick',
  'contextmenu',
  'mousedown',
  'mouseup',
  'mouseenter',
  'mouseleave',
  'mouseover',
  'mouseout',
  'mousemove',
  'pointerdown',
  'pointerup',
  'pointermove',
  'pointerenter',
  'pointerleave',
  'pointercancel',
  'touchstart',
  'touchend',
  'touchmove',
  'keydown',
  'keyup',
  'keypress',
  'focus',
  'blur',
  'focusin',
  'focusout',
  'input',
  'change',
  'submit',
  'reset',
  'scroll',
  'wheel',
  'drag',
  'dragstart',
  'dragend',
  'dragover',
  'dragenter',
  'dragleave',
  'drop',
  'copy',
  'cut',
  'paste',
  'load',
  'error',
  'animationend',
  'transitionend',
  'toggle',
  'beforetoggle',
  'resize',
]);
/** Angular / third-party directive inputs that can sit on any element. */
const FOREIGN_BINDING = /^(ng[A-Z]|form[A-Z]|formControl|routerLink|cdk|mat[A-Z])|^ngModel$/;

function levenshtein(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length]!;
}

function closest(word: string, candidates: Iterable<string>, max = 3): string | undefined {
  let best: string | undefined;
  let bestD = Infinity;
  for (const c of candidates) {
    const d = levenshtein(word.toLowerCase(), c.toLowerCase());
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return bestD <= Math.max(max, Math.floor(word.length / 3)) ? best : undefined;
}

/** A literal value of an attribute: `variant="raised"` → raised, `[variant]="'raised'"` → raised. */
function literal(attr: Attr): string | undefined {
  if (attr.value === undefined) return attr.kind === 'plain' ? '' : undefined;
  if (attr.kind === 'plain') return attr.value.includes('{{') ? undefined : attr.value;
  if (attr.kind === 'prop') return attr.value.trim().match(/^(['"])([^'"]*)\1$/)?.[2];
  return undefined;
}

/** `heart-bold` → { name: 'heart', weight: 'bold' }; `heart` → { name: 'heart' }. */
export function splitIconName(value: string, weights: string[]): { name: string; weight?: string } {
  const suffix = value.match(/-([a-z]+)$/)?.[1];
  return suffix && weights.includes(suffix)
    ? { name: value.slice(0, -suffix.length - 1), weight: suffix }
    : { name: value };
}

/** Warnings for `<sh-icon>name</sh-icon>` with a static name Phosphor doesn't have; bound or interpolated content is skipped. */
function checkIcons(html: string, icons: IconSet): TemplateIssue[] {
  const issues: TemplateIssue[] = [];
  const names = Object.keys(icons.icons);
  for (const m of blank(html).matchAll(/<sh-icon\b([^>]*)>([^<]*)<\/sh-icon\s*>/gi)) {
    const value = m[2]!.trim();
    // Empty after blanking `{{ }}`, or content set by a binding.
    if (!value || !/^[a-z0-9-]+$/.test(value) || /\[(innerText|textContent|innerHTML)\]/.test(m[1]!)) continue;
    const { name, weight } = splitIconName(value, icons.weights);
    const line = html.slice(0, m.index).split('\n').length;
    if (!icons.icons[name]) {
      const guess = icons.synonyms?.[name]?.[0] ?? closest(name, names, 2);
      issues.push({
        severity: 'warning',
        line,
        element: 'sh-icon',
        message: `Unknown icon "${value}": Phosphor has no "${name}", so ship-fg leaves it out of the font.${guess ? ` Did you mean "${weight ? `${guess}-${weight}` : guess}"?` : ''} Use search_icons to find one.`,
      });
    } else if (!weight && icons.noRegular?.includes(name)) {
      issues.push({
        severity: 'warning',
        line,
        element: 'sh-icon',
        message: `Icon "${name}" has no regular weight in Phosphor's font and renders nothing; use a weight, e.g. "${name}-bold".`,
      });
    }
  }
  return issues;
}

function list(values: string[]): string {
  return values.map((v) => (v === '' ? '""' : `"${v}"`)).join(', ');
}

export function validateTemplate(
  html: string,
  components: TemplateComponent[],
  options: {
    ts?: string;
    /** Element names the project defines itself; never reported as unknown. */ localElements?: Set<string>;
    /** Icon data (assets/mcp/icons.json); when given, unknown static `<sh-icon>` names are warnings. */
    icons?: IconSet;
  } = {}
): TemplateReport {
  const index = buildIndex(components);
  const issues: TemplateIssue[] = [];
  const used = new Map<string, TemplateComponent>();
  const add = (severity: TemplateIssue['severity'], tag: Tag, message: string, attribute?: string) =>
    issues.push({ severity, line: tag.line, element: tag.name, attribute, message });

  const renamedTags = new Map<string, { to: string; version: string }>();
  const removedInputs = new Map<string, string>();
  const renamedClasses: { from: string; to: string; on: string[]; version: string }[] = [];
  for (const r of ALL_RULES) {
    for (const s of r.selectors ?? []) renamedTags.set(s.from, { to: s.to, version: r.version });
    for (const ri of r.removedInputs ?? []) removedInputs.set(`${ri.tag}|${ri.input}`, r.version);
    for (const c of r.classes ?? []) renamedClasses.push({ ...c, version: r.version });
  }

  for (const tag of scanTags(html)) {
    const renamed = renamedTags.get(tag.name);
    if (renamed) {
      add('error', tag, `<${tag.name}> was renamed to <${renamed.to}> in ${renamed.version}.`);
      continue;
    }

    const names = new Set(
      tag.attrs
        .filter((a) => a.kind === 'plain' || a.kind === 'prop' || a.kind === 'twoWay')
        .map((a) => a.name.toLowerCase())
    );
    const matched = index.entries.filter((e) =>
      e.selectors.some(
        (s) => (!s.element || s.element === tag.name) && s.attrs.every((a) => names.has(a.toLowerCase()))
      )
    );
    const isShTag = tag.name.startsWith('sh-');

    if (options.localElements?.has(tag.name)) continue;

    if (isShTag && !index.shTags.has(tag.name)) {
      const bare = tag.name.slice(3).replace(/-/g, '');
      const directive = [...index.shNames].find((n) => levenshtein(n.slice(2).toLowerCase(), bare) <= 1);
      const guess = closest(tag.name, index.shTags, 2);
      const hint = directive
        ? ` ${directive} is a directive: put it on a native element, e.g. <${directive === 'shButton' ? 'button' : 'div'} ${directive}>.`
        : guess
          ? ` Did you mean <${guess}>?`
          : ' Use search_components to find the right one (ignore this if it is your own component).';
      add('error', tag, `Unknown ShipUI element <${tag.name}>.${hint}`);
      continue;
    }

    // `sh*` directive attributes no ShipUI selector knows.
    for (const a of tag.attrs) {
      if ((a.kind === 'plain' || a.kind === 'prop') && /^sh[A-Z]\w*$/.test(a.name) && !index.shNames.has(a.name)) {
        const guess = closest(a.name, index.shNames);
        add('error', tag, `Unknown ShipUI directive "${a.name}".${guess ? ` Did you mean "${guess}"?` : ''}`, a.name);
      }
    }

    for (const cls of renamedClasses) {
      if (!cls.on.includes(tag.name)) continue;
      const classAttr = tag.attrs.find((a) => a.kind === 'plain' && a.name === 'class');
      if (classAttr?.value?.split(/\s+/).includes(cls.from)) {
        add(
          'error',
          tag,
          `Class "${cls.from}" on <${tag.name}> was renamed to "${cls.to}" in ${cls.version}.`,
          'class'
        );
      }
    }

    if (!matched.length) continue;
    for (const e of matched) used.set(e.component.name, e.component);

    const inputs = new Map<string, TemplateComponent['inputs'][number]>();
    const outputs = new Set<string>();
    for (const e of matched) {
      for (const i of e.component.inputs) if (!inputs.has(i.name)) inputs.set(i.name, i);
      for (const o of e.component.outputs) outputs.add(o.name);
    }
    const owner = matched.find((e) => e.selectors.some((s) => s.element === tag.name))?.component;
    const label = owner ? `<${tag.name}>` : matched.map((e) => e.component.selector).join(' / ');

    for (const a of tag.attrs) {
      if (a.kind === 'skip') continue;
      const removedIn = removedInputs.get(`${tag.name}|${a.name}`);
      if (removedIn) {
        add('error', tag, `"${a.name}" was removed from <${tag.name}> in ${removedIn}; delete it.`, a.name);
        continue;
      }
      const input = inputs.get(a.name);

      if (a.kind === 'event') {
        if (!outputs.has(a.name) && !DOM_EVENTS.has(a.name) && !a.name.includes('.') && isShTag) {
          const guess = closest(a.name, outputs);
          add(
            'warning',
            tag,
            `${label} has no output "${a.name}" and it is not a DOM event.${guess ? ` Did you mean (${guess})?` : ''}`,
            a.name
          );
        }
        continue;
      }

      if (a.kind === 'twoWay') {
        if (!input) {
          if (isShTag && !FOREIGN_BINDING.test(a.name))
            add('error', tag, `${label} has no input "${a.name}" to bind two-way.`, a.name);
        } else if (!input.twoWay && !outputs.has(`${a.name}Change`)) {
          add(
            'error',
            tag,
            `[(${a.name})] needs a model input; ${label} has no "${a.name}Change" output. Use [${a.name}] instead.`,
            a.name
          );
        }
        continue;
      }

      if (input) {
        const value = literal(a);
        const bare = a.kind === 'plain' && a.value === undefined;
        if (input.options?.length && value !== undefined && !bare && !input.options.includes(value)) {
          add(
            'error',
            tag,
            `"${value}" is not a valid ${a.name} for ${label}. Use one of ${list(input.options)}.`,
            a.name
          );
        }
        continue;
      }

      if (!isShTag) continue;
      if (a.kind === 'prop') {
        if (FOREIGN_BINDING.test(a.name) || DOM_PROPS.has(a.name)) continue;
        const guess = closest(a.name, inputs.keys());
        add(
          'error',
          tag,
          `${label} has no input "${a.name}".${guess ? ` Did you mean [${guess}]?` : ` Inputs: ${[...inputs.keys()].join(', ') || 'none'}.`}`,
          a.name
        );
        continue;
      }
      const lower = a.name.toLowerCase();
      if (GLOBAL_ATTRS.has(lower) || /^(aria|data)-/.test(lower) || index.markerAttrs.has(lower)) continue;
      const guess = closest(a.name, inputs.keys(), 2);
      add(
        'warning',
        tag,
        `${label} has no input or slot "${a.name}"; it is left as a plain HTML attribute.${guess ? ` Did you mean ${guess}?` : ''}`,
        a.name
      );
    }

    if (owner) {
      for (const i of owner.inputs) {
        if (i.required && !names.has(i.name.toLowerCase())) {
          add('error', tag, `<${tag.name}> requires the "${i.name}" input.`, i.name);
        }
      }
    }
  }

  if (options.ts !== undefined && used.size) {
    const importsMatch = options.ts.match(/\bimports\s*:\s*\[([\s\S]*?)\]/);
    if (!importsMatch) {
      issues.push({
        severity: 'warning',
        line: 0,
        element: '',
        message:
          'No `imports: [...]` found in the component; ShipUI components and directives must be imported (standalone).',
      });
    } else {
      const imported = new Set(
        importsMatch[1]!
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      );
      for (const c of used.values()) {
        if (!imported.has(c.name)) {
          issues.push({
            severity: 'error',
            line: 0,
            element: c.selector,
            message: `${c.name} is used but not in imports. Add \`import { ${c.name} } from '${c.package ?? '@ship-ui/core'}';\` and list it in imports.`,
          });
        }
      }
    }
  }

  if (options.icons) issues.push(...checkIcons(html, options.icons));

  const errors = issues.filter((i) => i.severity === 'error');
  return {
    valid: errors.length === 0,
    errors,
    warnings: issues.filter((i) => i.severity === 'warning'),
    used: [...used.values()].map((c) => ({ selector: c.selector, name: c.name, package: c.package })),
  };
}

export function formatReport(report: TemplateReport, file?: string): string {
  const where = (i: TemplateIssue) => `${file ? `${file}:` : 'line '}${i.line || '-'}`;
  const lines = [...report.errors, ...report.warnings]
    .sort((a, b) => a.line - b.line)
    .map((i) => `${where(i)}  ${i.severity}  ${i.message}`);
  return lines.join('\n');
}
