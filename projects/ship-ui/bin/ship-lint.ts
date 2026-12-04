#!/usr/bin/env node
/**
 * Checks Angular templates against the ShipUI component data: unknown `sh-*` elements and `sh*` directives,
 * unknown or removed inputs, values outside an input's options, missing required inputs, two-way bindings on
 * non-model inputs, ShipUI classes missing from a component's `imports`, and (as warnings) static `<sh-icon>`
 * names Phosphor doesn't have. Same rules as the MCP
 * `validate_template` tool.
 *
 *   ship-lint                 # ./src
 *   ship-lint src/app libs    # several folders or files
 *   ship-lint --quiet         # errors only
 *   ship-lint --json          # machine-readable report
 *
 * Exits 1 when there are errors.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatReport,
  validateTemplate,
  type IconSet,
  type TemplateComponent,
  type TemplateIssue,
} from './src/validate-template';

const HELP = `Usage: ship-lint [paths...] [--quiet] [--json]

Checks Angular templates (.html files and inline templates in .ts files) for ShipUI mistakes.
Default path: ./src. Exits 1 when there are errors.`;

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(HELP);
  process.exit(0);
}
const known = new Set(['--quiet', '--json']);
const unknownFlag = args.find((a) => a.startsWith('-') && !known.has(a));
if (unknownFlag) {
  console.error(`Unknown option ${unknownFlag}\n\n${HELP}`);
  process.exit(2);
}
const quiet = args.includes('--quiet');
const asJson = args.includes('--json');
const targets = args.filter((a) => !a.startsWith('-'));
if (!targets.length) targets.push('src');

const here = dirname(fileURLToPath(import.meta.url));
const dataFile = [join(here, '../assets/mcp/components.json'), join(here, '../../assets/mcp/components.json')].find(
  existsSync
);
if (!dataFile) {
  console.error('ship-lint: ShipUI component data not found (assets/mcp/components.json).');
  process.exit(2);
}
const components: TemplateComponent[] = JSON.parse(readFileSync(dataFile, 'utf-8'));
const iconsFile = join(dirname(dataFile), 'icons.json');
const icons: IconSet | undefined = existsSync(iconsFile) ? JSON.parse(readFileSync(iconsFile, 'utf-8')) : undefined;

const SKIP_DIRS = new Set(['node_modules', 'dist', '.angular', '.git', 'coverage']);
function walk(p: string, out: string[]) {
  const st = statSync(p);
  if (st.isDirectory()) {
    for (const name of readdirSync(p)) if (!SKIP_DIRS.has(name)) walk(join(p, name), out);
  } else if (/\.(html|ts)$/.test(p) && !/\.(spec|d)\.ts$/.test(p)) {
    out.push(p);
  }
}

const files: string[] = [];
for (const t of targets) {
  const abs = resolve(t);
  if (!existsSync(abs)) {
    console.error(`ship-lint: ${t} does not exist.`);
    process.exit(2);
  }
  walk(abs, files);
}

/** Inline `template: \`…\`` of a component file, with the line it starts on. */
function inlineTemplate(ts: string): { html: string; line: number } | undefined {
  const m = ts.match(/\btemplate\s*:\s*`([\s\S]*?)(?<!\\)`/);
  if (!m || m.index === undefined) return undefined;
  const start = m.index + m[0].indexOf('`') + 1;
  return { html: m[1]!, line: ts.slice(0, start).split('\n').length };
}

/** The component .ts whose templateUrl points at this .html, to check imports. */
function ownerTs(htmlFile: string): string | undefined {
  const sibling = htmlFile.replace(/\.html$/, '.ts');
  const candidates = [
    sibling,
    ...readdirSync(dirname(htmlFile))
      .filter((f) => extname(f) === '.ts')
      .map((f) => join(dirname(htmlFile), f)),
  ];
  const base = htmlFile.split('/').pop()!;
  for (const c of candidates) {
    if (!existsSync(c)) continue;
    const src = readFileSync(c, 'utf-8');
    if (new RegExp(`templateUrl\\s*:\\s*['"\`](?:\\./)?${base.replace(/\./g, '\\.')}['"\`]`).test(src)) return src;
  }
  return undefined;
}

// Elements the project declares itself (`selector: 'sh-my-thing'`) are not ShipUI's to check.
const localElements = new Set<string>();
for (const file of files) {
  if (!file.endsWith('.ts')) continue;
  for (const m of readFileSync(file, 'utf-8').matchAll(/\bselector\s*:\s*['"`]([^'"`]+)['"`]/g)) {
    for (const sel of m[1]!.split(',')) {
      const el = sel.trim().match(/^[a-z][\w-]*/)?.[0];
      if (el) localElements.add(el);
    }
  }
}

const results: { file: string; errors: TemplateIssue[]; warnings: TemplateIssue[] }[] = [];
for (const file of files) {
  const source = readFileSync(file, 'utf-8');
  let html: string;
  let ts: string | undefined;
  let offset = 0;
  if (file.endsWith('.ts')) {
    if (!/@Component\s*\(/.test(source)) continue;
    const inline = inlineTemplate(source);
    if (!inline) continue;
    html = inline.html;
    ts = source;
    offset = inline.line - 1;
  } else {
    html = source;
    ts = ownerTs(file);
  }
  const report = validateTemplate(html, components, { ts, localElements, icons });
  const shift = (i: TemplateIssue) => ({ ...i, line: i.line ? i.line + offset : 0 });
  const errors = report.errors.map(shift);
  const warnings = quiet ? [] : report.warnings.map(shift);
  if (errors.length || warnings.length) results.push({ file: relative(process.cwd(), file), errors, warnings });
}

const errorCount = results.reduce((n, r) => n + r.errors.length, 0);
const warningCount = results.reduce((n, r) => n + r.warnings.length, 0);

if (asJson) {
  console.log(JSON.stringify({ errors: errorCount, warnings: warningCount, files: results }, null, 2));
} else {
  for (const r of results) {
    console.log(formatReport({ valid: !r.errors.length, errors: r.errors, warnings: r.warnings, used: [] }, r.file));
  }
  const checked = `${files.length} file${files.length === 1 ? '' : 's'} checked`;
  console.log(
    errorCount || warningCount
      ? `\n${errorCount} error${errorCount === 1 ? '' : 's'}, ${warningCount} warning${warningCount === 1 ? '' : 's'} (${checked}).`
      : `No ShipUI problems (${checked}).`
  );
}
process.exit(errorCount ? 1 : 0);
