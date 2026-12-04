/**
 * Reads the generated library data (assets/mcp/components.json, examples.json) and scans templates
 * against it. Everything the eval knows about ShipUI comes from here, so it follows the library.
 */
import fs from 'fs';
import path from 'path';
import type { TemplateComponent } from '../../../projects/ship-ui/bin/src/validate-template';
import { REPO_ROOT } from './paths';

const DATA_DIR = path.join(REPO_ROOT, 'projects/ship-ui/assets/mcp');

export interface Component extends TemplateComponent {
  examples?: { name: string; id: string }[];
}
export interface Example {
  name: string;
  path: string;
  html: string;
  ts: string;
}

export interface Library {
  components: Component[];
  examples: Record<string, Example>;
  byName: Map<string, Component>;
}

export function loadLibrary(): Library {
  const file = path.join(DATA_DIR, 'components.json');
  if (!fs.existsSync(file)) {
    throw new Error(`Library data missing: ${path.relative(REPO_ROOT, file)}. Run \`bun mcp-server/scan.ts\` first.`);
  }
  const components: Component[] = JSON.parse(fs.readFileSync(file, 'utf-8'));
  const exFile = path.join(DATA_DIR, 'examples.json');
  const examples = fs.existsSync(exFile) ? JSON.parse(fs.readFileSync(exFile, 'utf-8')) : {};
  return { components, examples, byName: new Map(components.map((c) => [c.name, c])) };
}

// --- Selectors -----------------------------------------------------------------

export interface SimpleSelector {
  element?: string;
  attrs: { name: string; value?: string }[];
}

/** `input[type=range]`, `[prefix]`, `sh-select`; undefined for anything fancier (`:not()`, descendants). */
export function parseSimple(sel: string): SimpleSelector | undefined {
  const s = sel.trim();
  const m = s.match(/^([a-zA-Z][\w-]*)?((?:\[[^\]]+\])*)$/);
  if (!s || !m) return undefined;
  const attrs = [...(m[2] ?? '').matchAll(/\[([^\]=]+)(?:=["']?([^\]"']*)["']?)?\]/g)].map((a) => ({
    name: a[1]!.trim(),
    value: a[2],
  }));
  return { element: m[1]?.toLowerCase(), attrs };
}

export function componentSelectors(c: Component): SimpleSelector[] {
  return [c.selector, ...(c.selectorAliases ?? [])]
    .flatMap((s) => s.split(','))
    .map(parseSimple)
    .filter((s): s is SimpleSelector => !!s);
}

/** Every alternative a component projects or looks for: `[prefix]`, `input`, `input[type=range]`, `[sort-handle]`. */
export function slotAlternatives(c: Component): string[] {
  const out = new Set<string>();
  for (const slot of c.slots ?? []) for (const alt of slot.split(',')) if (parseSimple(alt)) out.add(alt.trim());
  for (const m of c.markers ?? []) out.add(`[${m}]`);
  return [...out];
}

/** A directive (attribute-only selector), e.g. `[shButton]` → shButton. */
export function directiveAttr(c: Component): string | undefined {
  const sel = componentSelectors(c)[0];
  return sel && !sel.element && sel.attrs.length === 1 ? sel.attrs[0]!.name : undefined;
}

// --- Template scanning ------------------------------------------------------------

export interface Attr {
  raw: string;
  /** Without binding syntax: `[(value)]` → value. */
  name: string;
  kind: 'plain' | 'prop' | 'twoWay' | 'event' | 'other';
  value?: string;
}
export interface Tag {
  name: string;
  start: number;
  /** Index just past the opening tag's `>`. */
  end: number;
  /** Index of the matching `</name>` (or `end` when self-closing / void). */
  close: number;
  attrs: Attr[];
}

const VOID = new Set(['input', 'img', 'br', 'hr', 'meta', 'link', 'source', 'track', 'wbr', 'area', 'col', 'embed']);

function classify(raw: string): Pick<Attr, 'name' | 'kind'> {
  let m = raw.match(/^\[\((.+)\)\]$/);
  if (m) return { name: m[1]!, kind: 'twoWay' };
  m = raw.match(/^\[(.+)\]$/);
  if (m) return { name: m[1]!, kind: m[1]!.includes('.') ? 'other' : 'prop' };
  m = raw.match(/^\((.+)\)$/);
  if (m) return { name: m[1]!, kind: 'event' };
  if (/^[#*@]|^let-/.test(raw)) return { name: raw, kind: 'other' };
  return { name: raw, kind: 'plain' };
}

/** Opening tags with their attributes and the position of their closing tag. */
export function scanTags(source: string): Tag[] {
  const keep = (s: string) => s.replace(/[^\n]/g, ' ');
  const html = source.replace(/<!--[\s\S]*?-->/g, keep).replace(/\{\{[\s\S]*?\}\}/g, keep);
  const tags: Tag[] = [];
  const re = /<\/?([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
  const stack: Tag[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const name = m[1]!.toLowerCase();
    if (m[0][1] === '/') {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i]!.name === name) {
          stack[i]!.close = m.index;
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const body = m[2]!;
    const attrs: Attr[] = [];
    for (const a of body.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      const raw = a[1]!;
      attrs.push({ raw, value: a[2] ?? a[3] ?? a[4], ...classify(raw) });
    }
    const selfClosing = /\/\s*$/.test(body) || VOID.has(name);
    const tag: Tag = { name, start: m.index, end: m.index + m[0].length, close: m.index + m[0].length, attrs };
    tags.push(tag);
    if (!selfClosing) {
      tag.close = html.length;
      stack.push(tag);
    }
  }
  return tags;
}

function hasAttr(tag: Tag, name: string): Attr | undefined {
  const lower = name.toLowerCase();
  return tag.attrs.find((a) => a.kind !== 'event' && a.kind !== 'other' && a.name.toLowerCase() === lower);
}

export function matchesSelector(tag: Tag, sel: SimpleSelector): boolean {
  if (sel.element && sel.element !== tag.name) return false;
  return sel.attrs.every((s) => {
    const a = hasAttr(tag, s.name);
    return !!a && (s.value === undefined || a.value === s.value);
  });
}

export function matchesComponent(tag: Tag, c: Component): boolean {
  return componentSelectors(c).some((s) => matchesSelector(tag, s));
}

/** Tags strictly inside `outer`. */
export function inside(tags: Tag[], outer: Tag): Tag[] {
  return tags.filter((t) => t.start >= outer.end && t.start < outer.close);
}

/** A literal value: `variant="raised"` or `[variant]="'raised'"`. */
export function literal(a: Attr): string | undefined {
  if (a.kind === 'plain') return a.value !== undefined && !a.value.includes('{{') ? a.value : undefined;
  if (a.kind === 'prop') return a.value?.trim().match(/^(['"])([^'"]*)\1$/)?.[2];
  return undefined;
}

export { hasAttr };
