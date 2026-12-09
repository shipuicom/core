import fs from 'fs';
import path from 'path';
import * as sass from 'sass';
import ts from 'typescript';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootPath = path.join(__dirname, '..');
const SHIP_UI = path.join(rootPath, 'projects/ship-ui');
const STYLES_PATH = path.join(SHIP_UI, 'styles/components');
const EXAMPLES_PATH = path.join(rootPath, 'projects/design-system/src/app/ship');
const TYPES_FILE = path.join(SHIP_UI, 'src/lib/utilities/ship-types.ts');
const VARIABLES_FILE = path.join(SHIP_UI, 'styles/core/core/variables.scss');
const SHEET_FILE = path.join(SHIP_UI, 'styles/skins/_sheet.scss');

const DEFAULT_OUTPUT = path.join(SHIP_UI, 'assets/mcp/components.json');
const LOCAL_OUTPUT = path.join(__dirname, 'components.json');
/** Example sources, stored once and referenced from components.json by id (a page example is shared by many blocks). */
const EXAMPLES_FILE_NAME = 'examples.json';
/** The `ShipConfig` interface (provideShipUI / SHIP_CONFIG) with the inputs that fall back to each key. */
const CONFIG_FILE_NAME = 'ship-config.json';
const SHIP_CONFIG_FILE = path.join(SHIP_UI, 'src/lib/utilities/ship-config.ts');
/** Every Phosphor icon name `<sh-icon>` accepts, with aliases and search tags. */
const ICONS_FILE_NAME = 'icons.json';
const PHOSPHOR_DIR = path.join(rootPath, 'node_modules/@phosphor-icons/web');
const DEFAULT_SNIPPETS = path.join(rootPath, '.vscode/ship-ui-components.code-snippets');
/** The snippets the package publishes (`package.json` "snippets"); always regenerated so a release never ships a stale copy. */
const PACKAGE_SNIPPETS = path.join(SHIP_UI, 'snippets/ship-ui.code-snippets');

const OUTPUT_FILE = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_OUTPUT;
const SNIPPETS_FILE = process.argv[3] ? path.resolve(process.argv[3]) : DEFAULT_SNIPPETS;

if (!fs.existsSync(path.dirname(OUTPUT_FILE))) fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
if (!fs.existsSync(path.dirname(SNIPPETS_FILE))) fs.mkdirSync(path.dirname(SNIPPETS_FILE), { recursive: true });
if (!fs.existsSync(path.dirname(PACKAGE_SNIPPETS))) fs.mkdirSync(path.dirname(PACKAGE_SNIPPETS), { recursive: true });

interface Input {
  name: string;
  type: string;
  description?: string;
  defaultValue?: string;
  options?: string[];
  twoWay?: boolean;
  /** `input.required()` / `model.required()`: the binding must be set. */
  required?: boolean;
  /** The input's transform (e.g. `booleanAttribute`), so a plain attribute (`<sh-x disabled>`) is accepted. */
  transform?: string;
  /** Accepts a plain string attribute as well as a bound value (a transform, or a write type that includes string). */
  acceptsAttribute?: boolean;
  /** When unset, the value falls back to this ShipConfig path (e.g. `button.color`), then to `defaultValue`. */
  configKey?: string;
}
interface Output {
  name: string;
  type: string;
  description?: string;
  /** Implicit `<model>Change` output of a two-way `model()` input. */
  twoWayOf?: string;
}
/** A docs example; its html/ts live in examples.json under `id`. */
interface ExampleRef {
  name: string;
  id: string;
}
interface ExampleSource {
  name: string;
  path: string;
  html: string;
  ts: string;
}
interface ComponentData {
  name: string;
  selector: string;
  selectorAliases?: string[];
  package?: string;
  kind: 'component' | 'directive' | 'service';
  path: string;
  /** One-line summary: the class JSDoc, else built from the docs page title, category and keywords. */
  description?: string;
  /** Usage notes from the docs page (`<app-property-viewer>` prose), markdown. */
  usage?: string;
  /** Docs site route, e.g. `/selects`. */
  docs?: string;
  keywords?: string[];
  /** `<ng-content select>` values: where projected children go (e.g. `sh-avatar, [avatar]`, `[footer]`). */
  slots?: string[];
  /** Attributes the component looks for on its children (`querySelector('[sort-handle]')`), e.g. drag handles. */
  markers?: string[];
  inputs: Input[];
  outputs: Output[];
  methods: { name: string; parameters: string; returnType: string; description?: string }[];
  cssVariables: { name: string; defaultValue?: string; description?: string }[];
  examples: ExampleRef[];
}
interface Snippet {
  prefix: string;
  body: string[];
  description?: string;
}

const LIFECYCLE = new Set([
  'constructor',
  'ngOnInit',
  'ngOnDestroy',
  'ngOnChanges',
  'ngAfterViewInit',
  'ngAfterViewChecked',
  'ngAfterContentInit',
  'ngAfterContentChecked',
  'ngDoCheck',
]);
// ControlValueAccessor plumbing — public by contract but never called by consumers.
const CVA = new Set(['writeValue', 'registerOnChange', 'registerOnTouched', 'setDisabledState']);

// Exported-but-internal classes: the editor's auto-rendered overlays and its
// engine/selection services. Consumers never instantiate these directly, so
// they are excluded from the documented API surface.
const INTERNAL = new Set([
  'ShipEditorContextualToolbar',
  'ShipEditorImagePopover',
  'ShipEditorImageResize',
  'ShipEditorLinkPopover',
  'ShipEditorSlashMenu',
  'EditorEngineService',
  'EditorSelectionService',
  'ShipWindowNode',
]);

// Public-but-internal helper methods that carry no detectable signal (they take
// primitive/DOM args, aren't wired into a template, and some are exercised by
// unit tests so can't be made private). Excluded from the documented API.
const INTERNAL_METHODS: Record<string, Set<string>> = {
  ShipSortable: new Set([
    'getIndexOfElement',
    'processDragEnter',
    'processDragLeave',
    'processDragOver',
    'cancelTouchDrag',
    'getVisualIndexOfElement',
    'dragEnd',
  ]),
  ShipBlueprint: new Set(['endNodeDrag', 'endPan']),
  ShipAlertContainer: new Set(['getElementHeight', 'transformY']),
};

// --- Known union types (for input options) --------------------------------

function parseKnownTypes(): Record<string, string[]> {
  const types: Record<string, string[]> = {};
  if (!fs.existsSync(TYPES_FILE)) return types;
  const content = fs.readFileSync(TYPES_FILE, 'utf-8');

  const arrayMap: Record<string, string[]> = {};
  for (const m of content.matchAll(/export const (__SHIP_[A-Z_]+)\s*=\s*\[([\s\S]*?)\]\s*as\s*const;/g)) {
    // Keep intentional empty-string members (e.g. the "" default variant).
    arrayMap[m[1]!] = m[2]!
      .split(',')
      .map((v) => v.trim())
      .filter((v) => v.length > 0)
      .map((v) => v.replace(/^['"]|['"]$/g, ''));
  }
  for (const m of content.matchAll(/export type (\w+)\s*=\s*([\s\S]*?);/g)) {
    const name = m[1]!;
    const def = m[2]!;
    const typeofMatch = def.match(/typeof (__SHIP_[A-Z_]+)\)?\s*\[number\]/);
    if (typeofMatch && arrayMap[typeofMatch[1]!]) {
      types[name] = arrayMap[typeofMatch[1]!]!;
    } else {
      const values = def
        .split('|')
        .map((v) => v.trim())
        .filter((v) => v.startsWith("'") || v.startsWith('"'))
        .map((v) => v.replace(/['"]/g, ''));
      if (values.length > 0) types[name] = values;
    }
  }
  return types;
}

function optionsFor(typeText: string | undefined, known: Record<string, string[]>): string[] | undefined {
  if (!typeText) return undefined;
  for (const part of typeText.split('|').map((s) => s.trim())) {
    const base = part.replace(/\[\]$/, '').trim();
    if (known[base]) return known[base];
  }
  if (typeText.includes('|')) {
    const lits = [...typeText.matchAll(/'([^']*)'|"([^"]*)"/g)].map((m) => m[1] ?? m[2] ?? '');
    if (lits.length > 0) return lits;
  }
  return undefined;
}

// --- CSS variables --------------------------------------------------------

const BASE_FONT_PX = 16; // styles/core/helpers/fn/p2r.scss $base-font-size-in-px

/** `p2r(210)` → `13.125rem`, `p2r(4 8)` → `0.25rem 0.5rem`, mirroring the SCSS helper. */
function p2r(args: string): string {
  return args
    .trim()
    .split(/\s+/)
    .map((a) => {
      if (a === 'auto') return a;
      const n = parseFloat(a);
      if (Number.isNaN(n)) return a;
      if (n === 0) return '0';
      return `${+(n / BASE_FONT_PX).toFixed(4)}rem`;
    })
    .join(' ');
}

/** Resolves what can be resolved statically in a raw SCSS value; `undefined` when it still depends on SCSS state. */
function resolveScssValue(raw: string): string | undefined {
  const v = raw
    .trim()
    .replace(/#\{\s*p2r\(([^)]*)\)\s*\}/g, (_, a) => p2r(a))
    .replace(/\bp2r\(([^)]*)\)/g, (_, a) => p2r(a));
  return /#\{|\$|@/.test(v) ? undefined : v;
}

/**
 * CSS custom properties a stylesheet declares, with their first (base) value. The file is compiled with Sass so
 * helper calls, loops and mixins (`@include pal.emit-all()`) yield the real names and values; mixin-only partials
 * that emit nothing, or files that fail to compile on their own, fall back to a static scan.
 */
function scssVars(file: string): ComponentData['cssVariables'] {
  const out: ComponentData['cssVariables'] = [];
  if (!fs.existsSync(file)) return out;
  const add = (name: string, value: string | undefined) => {
    if (!out.some((v) => v.name === name)) out.push({ name, defaultValue: value });
  };
  let compiled = '';
  try {
    compiled = sass.compile(file, {
      loadPaths: [path.join(SHIP_UI, 'styles'), SHIP_UI],
      quietDeps: true,
      logger: sass.Logger.silent,
    }).css;
  } catch {
    // fall through to the static scan
  }
  for (const m of compiled.matchAll(/(--[\w-]+):\s*([^;]+);/g)) add(m[1]!, m[2]!.trim());
  if (out.length) return out;
  const content = fs.readFileSync(file, 'utf-8');
  for (const m of content.matchAll(/(--[\w-]+(?:#\{[^}]+\}[\w-]*)*):\s*([^;!]+)/g)) {
    if (m[1]!.includes('#{')) continue; // interpolated name (generated in a loop)
    add(m[1]!, resolveScssValue(m[2]!));
  }
  return out;
}

// --- AST helpers ----------------------------------------------------------

const sk = ts.SyntaxKind;

function decoratorCall(node: ts.Node, names: string[]): ts.CallExpression | undefined {
  if (!ts.canHaveDecorators(node)) return undefined;
  for (const dec of ts.getDecorators(node as ts.HasDecorators) ?? []) {
    const e = dec.expression;
    if (ts.isCallExpression(e) && ts.isIdentifier(e.expression) && names.includes(e.expression.text)) return e;
    if (ts.isIdentifier(e) && names.includes(e.text)) return undefined; // bare decorator, no meta
  }
  return undefined;
}
function hasDecorator(node: ts.Node, names: string[]): boolean {
  if (!ts.canHaveDecorators(node)) return false;
  for (const dec of ts.getDecorators(node as ts.HasDecorators) ?? []) {
    const e = dec.expression;
    const id = ts.isCallExpression(e) ? e.expression : e;
    if (ts.isIdentifier(id) && names.includes(id.text)) return true;
  }
  return false;
}
function hasModifier(node: ts.Node, kinds: ts.SyntaxKind[]): boolean {
  const mods = ts.canHaveModifiers(node) ? ts.getModifiers(node as ts.HasModifiers) : undefined;
  return !!mods?.some((m) => kinds.includes(m.kind));
}
function metaProp(obj: ts.ObjectLiteralExpression | undefined, name: string): ts.Expression | undefined {
  if (!obj) return undefined;
  for (const p of obj.properties) {
    if (ts.isPropertyAssignment(p) && p.name.getText() === name) return p.initializer;
  }
  return undefined;
}
function litText(node: ts.Expression | undefined): string | undefined {
  if (!node) return undefined;
  if (ts.isStringLiteralLike(node)) return node.text;
  return undefined;
}
function jsdoc(node: ts.Node): string {
  const parts = ts.getJSDocCommentsAndTags(node);
  for (const p of parts) {
    if (ts.isJSDoc(p) && p.comment) return typeof p.comment === 'string' ? p.comment.trim() : '';
  }
  return '';
}

// Collect method names referenced as event-handlers in a `host` metadata object.
function hostHandlers(hostObj: ts.Expression | undefined): Set<string> {
  const out = new Set<string>();
  if (!hostObj || !ts.isObjectLiteralExpression(hostObj)) return out;
  for (const p of hostObj.properties) {
    if (!ts.isPropertyAssignment(p)) continue;
    const key = p.name.getText().replace(/['"]/g, '');
    if (/^\(.*\)$/.test(key) || key.startsWith('@')) {
      const val = litText(p.initializer) ?? '';
      for (const m of val.matchAll(/(\w+)\s*\(/g)) out.add(m[1]!);
    }
  }
  return out;
}
// Collect every method name invoked anywhere in an Angular template — event
// handlers ((click)="x()"), property bindings ([style]="y()") and interpolations
// ({{ z() }}). A method wired into the view is internal glue, not public API.
function templateHandlers(html: string): Set<string> {
  const out = new Set<string>();
  for (const m of html.matchAll(/(\w+)\s*\(/g)) out.add(m[1]!);
  return out;
}

/** `<ng-content select="…">` values of a template, in order; undefined when there are none. */
function templateSlots(html: string): string[] | undefined {
  const slots = [...html.matchAll(/<ng-content\b[^>]*\bselect\s*=\s*(["'])(.*?)\1/g)].map((m) => m[2]!.trim());
  return slots.length ? [...new Set(slots)] : undefined;
}

/** Attribute names a class looks up in the DOM: `querySelector('[x]')`, `closest('[x]')`, `hasAttribute('x')`. */
function markerAttributes(code: string): string[] | undefined {
  const found = new Set<string>();
  for (const m of code.matchAll(/(?:querySelector(?:All)?|closest|matches)\s*(?:<[^>]*>)?\(\s*(['"`])([^'"`]*)\1/g)) {
    for (const a of m[2]!.matchAll(/\[([\w-]+)\]/g)) found.add(a[1]!);
  }
  for (const m of code.matchAll(/hasAttribute\(\s*['"]([\w-]+)['"]/g)) found.add(m[1]!);
  for (const a of [...found]) if (/^(aria-|data-|role$|tabindex$|disabled$|hidden$|id$)/.test(a)) found.delete(a);
  return found.size ? [...found].sort() : undefined;
}

function inferType(arg: ts.Expression | undefined): string {
  if (!arg) return 'unknown';
  switch (arg.kind) {
    case sk.TrueKeyword:
    case sk.FalseKeyword:
      return 'boolean';
    case sk.NumericLiteral:
      return 'number';
    case sk.StringLiteral:
    case sk.NoSubstitutionTemplateLiteral:
      return 'string';
    case sk.ArrayLiteralExpression:
      return 'any[]';
    case sk.NullKeyword:
      return 'any';
    case sk.ObjectLiteralExpression:
      return 'object';
  }
  return 'unknown';
}

// Resolve every .ts file reachable from an entry-point public-api.ts by
// following `export ... from './rel'` chains. This is the public-API boundary.
function publicFiles(entryDir: string): string[] {
  const start = path.join(entryDir, 'public-api.ts');
  if (!fs.existsSync(start)) return [];
  const seen = new Set<string>();
  const files: string[] = [];
  const queue = [start];
  while (queue.length) {
    const file = queue.shift()!;
    if (seen.has(file) || !fs.existsSync(file)) continue;
    seen.add(file);
    const src = fs.readFileSync(file, 'utf-8');
    let hasClass = false;
    for (const m of src.matchAll(/\bfrom\s+['"](\.[^'"]+)['"]/g)) {
      const rel = m[1]!;
      const cand = [rel + '.ts', path.join(rel, 'index.ts'), rel];
      for (const c of cand) {
        const abs = path.resolve(path.dirname(file), c);
        if (fs.existsSync(abs) && abs.endsWith('.ts')) {
          queue.push(abs);
          break;
        }
      }
    }
    if (/@(Component|Directive|Injectable)\b/.test(src)) hasClass = true;
    if (hasClass && file !== start) files.push(file);
  }
  return files;
}

// --- Base classes -----------------------------------------------------------

/** Every .ts file reachable from `start` through relative `from './x'` specifiers. */
function reachableFiles(start: string): string[] {
  const seen = new Set<string>();
  const queue = [start];
  while (queue.length) {
    const file = queue.shift()!;
    if (seen.has(file) || !fs.existsSync(file)) continue;
    seen.add(file);
    const src = fs.readFileSync(file, 'utf-8');
    for (const m of src.matchAll(/\bfrom\s+['"](\.[^'"]+)['"]/g)) {
      for (const c of [m[1]! + '.ts', path.join(m[1]!, 'index.ts'), m[1]!]) {
        const abs = path.resolve(path.dirname(file), c);
        if (fs.existsSync(abs) && abs.endsWith('.ts')) {
          queue.push(abs);
          break;
        }
      }
    }
  }
  return [...seen];
}

const sourceFiles = new Map<string, ts.SourceFile>();
function sourceFile(file: string): ts.SourceFile {
  let sf = sourceFiles.get(file);
  if (!sf) {
    sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf-8'), ts.ScriptTarget.Latest, true);
    sourceFiles.set(file, sf);
  }
  return sf;
}

/** Candidate files for an import specifier: a relative file, or a `@ship-ui/core[/entry]` public API. */
function filesForSpecifier(spec: string, fromFile: string): string[] {
  if (spec.startsWith('.')) {
    for (const c of [spec + '.ts', path.join(spec, 'index.ts')]) {
      const abs = path.resolve(path.dirname(fromFile), c);
      if (fs.existsSync(abs)) return [abs];
    }
    return [];
  }
  const m = spec.match(/^@ship-ui\/core(?:\/([\w-]+))?$/);
  if (!m) return [];
  const entry = m[1] ? path.join(SHIP_UI, m[1]) : path.join(SHIP_UI, 'src');
  return reachableFiles(path.join(entry, 'public-api.ts'));
}

/** The class `cls` extends, when it is declared in this library, with the type arguments it is given. */
function resolveBaseClass(
  cls: ts.ClassDeclaration,
  sf: ts.SourceFile,
  file: string
): { cls: ts.ClassDeclaration; sf: ts.SourceFile; file: string; typeArgs: Record<string, string> } | undefined {
  const ext = cls.heritageClauses?.find((h) => h.token === sk.ExtendsKeyword)?.types[0];
  if (!ext || !ts.isIdentifier(ext.expression)) return undefined;
  const baseName = ext.expression.text;

  let candidates = [file];
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const named = stmt.importClause?.namedBindings;
    if (named && ts.isNamedImports(named) && named.elements.some((e) => e.name.text === baseName)) {
      candidates = filesForSpecifier(stmt.moduleSpecifier.text, file);
      break;
    }
  }
  for (const f of candidates) {
    if (!new RegExp(`class\\s+${baseName}\\b`).test(fs.readFileSync(f, 'utf-8'))) continue;
    const bsf = sourceFile(f);
    const bcls = bsf.statements.find(
      (s): s is ts.ClassDeclaration => ts.isClassDeclaration(s) && s.name?.text === baseName
    );
    if (!bcls) continue;
    const typeArgs: Record<string, string> = {};
    bcls.typeParameters?.forEach((tp, i) => {
      const given = ext.typeArguments?.[i]?.getText(sf) ?? tp.default?.getText(bsf);
      if (given) typeArgs[tp.name.text] = given;
    });
    return { cls: bcls, sf: bsf, file: f, typeArgs };
  }
  return undefined;
}

// --- Per-class extraction -------------------------------------------------

function aliasOf(member: ts.PropertyDeclaration): string | undefined {
  const call = member.initializer;
  if (!call || !ts.isCallExpression(call)) return undefined;
  for (const a of call.arguments) {
    if (ts.isObjectLiteralExpression(a)) {
      const al = litText(metaProp(a, 'alias'));
      if (al) return al;
    }
  }
  return undefined;
}

const ATTRIBUTE_TRANSFORMS = /^(booleanAttribute|numberAttribute)$/;

/** Appends the public inputs, outputs and methods declared directly on `cls`. */
function collectMembers(
  cls: ts.ClassDeclaration,
  sf: ts.SourceFile,
  className: string,
  known: Record<string, string[]>,
  excludedHandlers: Set<string>,
  typeArgs: Record<string, string>,
  inputs: Input[],
  outputs: Output[],
  methods: ComponentData['methods']
) {
  // Substitute a generic base's type parameters (ShipSelectionGroup<T> extended as <string>).
  const subst = (t: string) =>
    Object.entries(typeArgs).reduce((acc, [k, v]) => acc.replace(new RegExp(`\\b${k}\\b`, 'g'), v), t);

  for (const member of cls.members) {
    if (hasModifier(member, [sk.PrivateKeyword, sk.ProtectedKeyword])) continue;
    if (member.name && ts.isPrivateIdentifier(member.name)) continue;

    // Signal input / model / output
    if (ts.isPropertyDeclaration(member) && member.initializer && ts.isCallExpression(member.initializer)) {
      const call = member.initializer;
      const callee = call.expression.getText(sf); // 'input', 'input.required', 'model', 'output', ...
      const memberName = member.name.getText(sf);
      const isInput = callee === 'input' || callee === 'input.required';
      const isModel = callee === 'model' || callee === 'model.required';
      const isOutput = callee === 'output';
      const required = callee.endsWith('.required');

      if (isInput || isModel || isOutput) {
        const typeArg = call.typeArguments?.[0] ? subst(call.typeArguments[0].getText(sf)) : undefined;
        const writeType = call.typeArguments?.[1] ? subst(call.typeArguments[1].getText(sf)) : undefined;
        const alias = aliasOf(member);
        let transform: string | undefined;
        for (const a of call.arguments) {
          if (ts.isObjectLiteralExpression(a)) transform = metaProp(a, 'transform')?.getText(sf) ?? transform;
        }
        const publicName = alias ?? memberName;
        if (isOutput) {
          outputs.push({ name: publicName, type: typeArg ?? 'void', description: jsdoc(member) });
          continue;
        }
        // default: first arg unless it's the (only) options object of a required signal
        let defaultValue: string | undefined;
        const first = call.arguments[0];
        if (first && !(required && ts.isObjectLiteralExpression(first))) {
          defaultValue = first.getText(sf);
        }
        const type = typeArg ?? inferType(first);
        const acceptsAttribute =
          (transform !== undefined && ATTRIBUTE_TRANSFORMS.test(transform)) || /\bstring\b/.test(writeType ?? '');
        inputs.push({
          name: publicName,
          type,
          description: jsdoc(member),
          defaultValue,
          options: optionsFor(typeArg, known),
          twoWay: isModel || undefined,
          required: required || undefined,
          transform,
          acceptsAttribute: acceptsAttribute || undefined,
        });
        if (isModel) {
          outputs.push({
            name: `${publicName}Change`,
            type,
            description: `Emits the new \`${publicName}\` value (the change half of \`[(${publicName})]\`).`,
            twoWayOf: publicName,
          });
        }
        continue;
      }
    }

    // Traditional @Input()/@Output()
    if (ts.isPropertyDeclaration(member) || ts.isGetAccessor(member) || ts.isSetAccessor(member)) {
      if (hasDecorator(member, ['Input'])) {
        const type = member.type ? subst(member.type.getText(sf)) : 'any';
        inputs.push({
          name: member.name.getText(sf),
          type,
          description: jsdoc(member),
          options: optionsFor(type, known),
        });
        continue;
      }
      if (hasDecorator(member, ['Output'])) {
        outputs.push({ name: member.name.getText(sf), type: 'any', description: jsdoc(member) });
        continue;
      }
    }

    // Public methods (consumer-facing only)
    if (ts.isMethodDeclaration(member)) {
      if (hasModifier(member, [sk.AbstractKeyword])) continue;
      const mName = member.name.getText(sf);
      if (LIFECYCLE.has(mName) || CVA.has(mName)) continue;
      if (INTERNAL_METHODS[className]?.has(mName)) continue;
      if (hasDecorator(member, ['HostListener'])) continue;
      if (excludedHandlers.has(mName)) continue;
      // DOM event handlers / canvas-render helpers are internal wiring, not API.
      const firstParamType = member.parameters[0]?.type?.getText(sf) ?? '';
      if (/Event|Touch|CanvasRenderingContext2D/.test(firstParamType)) continue;
      const params = member.parameters.map((p) => subst(p.getText(sf))).join(', ');
      methods.push({
        name: mName,
        parameters: params,
        returnType: member.type ? subst(member.type.getText(sf)) : 'void',
        description: jsdoc(member),
      });
    }
  }
}

function extractClass(
  cls: ts.ClassDeclaration,
  sf: ts.SourceFile,
  filePath: string,
  entryDir: string,
  known: Record<string, string[]>
): ComponentData | null {
  const name = cls.name?.text;
  if (!name || INTERNAL.has(name)) return null;

  const comp = decoratorCall(cls, ['Component']);
  const dir = decoratorCall(cls, ['Directive']);
  const inj = decoratorCall(cls, ['Injectable']);
  const kind: ComponentData['kind'] = comp ? 'component' : dir ? 'directive' : inj ? 'service' : 'component';
  const decoCall = comp ?? dir ?? inj;
  if (!comp && !dir && !inj) return null;

  const meta =
    decoCall && decoCall.arguments[0] && ts.isObjectLiteralExpression(decoCall.arguments[0])
      ? (decoCall.arguments[0] as ts.ObjectLiteralExpression)
      : undefined;

  let selectorRaw = litText(metaProp(meta, 'selector'));
  if (!selectorRaw && inj) {
    selectorRaw = name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
  }
  if (!selectorRaw) return null;
  const selectorTokens = selectorRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const selector = selectorTokens[0]!;
  const selectorAliases = selectorTokens.slice(1);

  // Event-handler names to exclude from the public method list.
  const excludedHandlers = hostHandlers(metaProp(meta, 'host'));
  const inlineTemplate = litText(metaProp(meta, 'template'));
  const templateUrl = litText(metaProp(meta, 'templateUrl'));
  let templateHtml = inlineTemplate ?? '';
  if (templateUrl) {
    const tp = path.resolve(path.dirname(filePath), templateUrl);
    if (fs.existsSync(tp)) templateHtml = fs.readFileSync(tp, 'utf-8');
  }
  for (const h of templateHandlers(templateHtml)) excludedHandlers.add(h);

  const inputs: Input[] = [];
  const outputs: ComponentData['outputs'] = [];
  const methods: ComponentData['methods'] = [];
  collectMembers(cls, sf, name, known, excludedHandlers, {}, inputs, outputs, methods);

  // Members inherited from base classes (e.g. ShipTabs extends ShipSelectionGroup<string> → `value`, `closable`).
  // The subclass wins on a name clash, so its own members are collected first and dedupe keeps the first.
  let current: { cls: ts.ClassDeclaration; sf: ts.SourceFile; file: string } = { cls, sf, file: filePath };
  for (let depth = 0; depth < 5; depth++) {
    const base = resolveBaseClass(current.cls, current.sf, current.file);
    if (!base) break;
    const baseMeta = decoratorCall(base.cls, ['Component', 'Directive']);
    const baseMetaObj =
      baseMeta?.arguments[0] && ts.isObjectLiteralExpression(baseMeta.arguments[0]) ? baseMeta.arguments[0] : undefined;
    const baseExcluded = hostHandlers(metaProp(baseMetaObj, 'host'));
    for (const h of excludedHandlers) baseExcluded.add(h);
    collectMembers(
      base.cls,
      base.sf,
      base.cls.name?.text ?? '',
      known,
      baseExcluded,
      base.typeArgs,
      inputs,
      outputs,
      methods
    );
    current = base;
  }

  // ShipConfig fallbacks: `shipComponentClasses('button', { color: this.color })` and
  // `this.color() ?? this.#config?.avatar?.color` both make the input default to a ShipConfig value.
  const memberToInput = new Map<string, Input>();
  for (const m of cls.members) {
    if (!ts.isPropertyDeclaration(m)) continue;
    const memberName = m.name.getText(sf);
    const inp = inputs.find((i) => i.name === memberName || i.name === aliasOf(m));
    if (inp) memberToInput.set(memberName, inp);
  }
  for (const inp of inputs) if (!memberToInput.has(inp.name)) memberToInput.set(inp.name, inp);
  const clsText = cls.getText(sf);
  for (const m of clsText.matchAll(/shipComponentClasses\(\s*['"](\w+)['"]\s*,\s*\{([\s\S]*?)\}\s*\)/g)) {
    for (const p of m[2]!.matchAll(/(\w+)\s*:\s*this\.(\w+)/g)) {
      const inp = memberToInput.get(p[2]!);
      if (inp && !inp.configKey) inp.configKey = `${m[1]}.${p[1]}`;
    }
  }
  for (const m of clsText.matchAll(
    /this\.(\w+)\(\)\s*(?:\?\?|\|\|)\s*\(?\s*this\.#?\w*[cC]onfig\??\.(\w+)\??\.(\w+)/g
  )) {
    const inp = memberToInput.get(m[1]!);
    if (inp && !inp.configKey) inp.configKey = `${m[2]}.${m[3]}`;
  }

  // Dedupe by name, preferring a variant that carries a description. Overloaded
  // methods appear multiple times (signatures + implementation) and the JSDoc
  // lives on the first signature — keep it rather than the undocumented impl.
  const dedupe = <T extends { name: string; description?: string }>(arr: T[]) => {
    const map = new Map<string, T>();
    for (const x of arr) {
      const prev = map.get(x.name);
      if (!prev || (!prev.description?.trim() && x.description?.trim())) map.set(x.name, x);
    }
    return Array.from(map.values());
  };

  // CSS variables from declared styleUrl(s) + the styles/components mapping.
  const cssVariables: ComponentData['cssVariables'] = [];
  const addVars = (file: string) => {
    for (const v of scssVars(file)) if (!cssVariables.some((x) => x.name === v.name)) cssVariables.push(v);
  };
  const styleUrl = litText(metaProp(meta, 'styleUrl'));
  if (styleUrl) addVars(path.resolve(path.dirname(filePath), styleUrl));
  const styleUrlsNode = metaProp(meta, 'styleUrls');
  if (styleUrlsNode && ts.isArrayLiteralExpression(styleUrlsNode)) {
    for (const el of styleUrlsNode.elements) {
      const u = litText(el);
      if (u) addVars(path.resolve(path.dirname(filePath), u));
    }
  }
  // Legacy mapping for components whose vars live in styles/components/.
  const mappedScss = selector.replace(/^\[?sh-?/, 'ship-').replace(/\]$/, '') + '.scss';
  addVars(path.join(STYLES_PATH, mappedScss));

  return {
    name,
    selector,
    selectorAliases: selectorAliases.length ? selectorAliases : undefined,
    package: `@ship-ui/core/${path.basename(entryDir)}`,
    kind,
    path: path.relative(rootPath, filePath),
    description: jsdoc(cls) || undefined,
    slots: templateSlots(templateHtml),
    markers: markerAttributes(clsText),
    inputs: dedupe(inputs),
    outputs: dedupe(outputs),
    methods: dedupe(methods),
    cssVariables,
    examples: [],
  };
}

// --- Docs (description / keywords / examples) -----------------------------

/** Example sources by id (`<docs dir>/<example dir>`), written to examples.json. */
const exampleSources = new Map<string, ExampleSource>();

/** The docs examples of a page, registered once in `exampleSources`; sorted so the output is stable. */
function docsExamples(docsDir: string): { ref: ExampleRef; html: string }[] {
  const exDir = path.join(docsDir, 'examples');
  if (!fs.existsSync(exDir)) return [];
  const out: { ref: ExampleRef; html: string }[] = [];
  for (const eDir of fs.readdirSync(exDir).sort()) {
    const eDirPath = path.join(exDir, eDir);
    if (!fs.statSync(eDirPath).isDirectory()) continue;
    const eFiles = fs.readdirSync(eDirPath).sort();
    const html = eFiles.find((f) => f.endsWith('.html'));
    const tsf = eFiles.find((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'));
    if (!html || !tsf) continue;
    const id = `${path.basename(docsDir)}/${eDir}`;
    const htmlText = fs.readFileSync(path.join(eDirPath, html), 'utf-8');
    if (!exampleSources.has(id)) {
      exampleSources.set(id, {
        name: eDir,
        path: path.relative(rootPath, eDirPath),
        html: htmlText,
        ts: fs.readFileSync(path.join(eDirPath, tsf), 'utf-8'),
      });
    }
    out.push({ ref: { name: eDir, id }, html: htmlText });
  }
  return out;
}

/** `<app-property-viewer>` docs prose → markdown. */
function propertyViewerMarkdown(html: string): string | undefined {
  const m = html.match(/<app-property-viewer>([\s\S]*?)<\/app-property-viewer>/);
  if (!m?.[1]) return undefined;
  return m[1]
    .replace(/<section>/g, '')
    .replace(/<\/section>/g, '\n\n')
    .replace(/<h4>(.*?)<\/h4>/g, '### $1\n')
    .replace(/<p>/g, '')
    .replace(/<\/p>/g, '\n')
    .replace(/<code>(.*?)<\/code>/g, '`$1`')
    .replace(/<b>(.*?)<\/b>/g, '**$1**')
    .replace(/<li>(.*?)<\/li>/g, '- $1')
    .replace(/<ul>/g, '')
    .replace(/<\/ul>/g, '\n')
    .replace(/<br\s*\/?>/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l, i, arr) => l !== '' || (i > 0 && arr[i - 1] !== ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * The page html files of a docs directory, best source first. Docs pages are split into tabs: `<dir>.html` is the
 * shell that carries `@keywords`, `<dir>-overview.html` the property-viewer prose, and the other tabs follow.
 * Example tabs and stale `*.component.html` leftovers come last so they never shadow the live pages.
 */
function docsPages(docsDir: string): string[] {
  const dir = path.basename(docsDir);
  const rank = (f: string) =>
    f === `${dir}-overview.html`
      ? 0
      : f === `${dir}.html`
        ? 1
        : f.endsWith('.component.html')
          ? 4
          : f.includes('example')
            ? 3
            : 2;
  return fs
    .readdirSync(docsDir)
    .filter((f) => f.endsWith('.html'))
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .map((f) => path.join(docsDir, f));
}

/** Docs site search categories (`app.config.ts`) by docs dir, e.g. `selects` → `Form Fields`. */
const docsCategories = (() => {
  const file = path.join(rootPath, 'projects/design-system/src/app/app.config.ts');
  const out = new Map<string, string>();
  if (!fs.existsSync(file)) return out;
  const src = fs.readFileSync(file, 'utf-8');
  for (const m of src.matchAll(/id:\s*'([\w-]+)'[^}]*?category:\s*'([^']+)'/gs)) out.set(m[1]!, m[2]!);
  return out;
})();

/** The docs dir of an entry: `ship-checkbox` → `checkboxes`, `ship-radio` → `radio-buttons`, `ship-tree` → `tree`. */
function docsDirFor(base: string): string | undefined {
  const dirs = fs.readdirSync(EXAMPLES_PATH).filter((d) => fs.statSync(path.join(EXAMPLES_PATH, d)).isDirectory());
  const match = [base + 's', base + 'es', base, base + '-buttons'].find((d) => dirs.includes(d));
  return match ? path.join(EXAMPLES_PATH, match) : undefined;
}

/** `sh-select` → `select`, `[shButton]` → `button`, `router-outlet[shViewTransition]` → `view-transition`. */
function selectorStem(selector: string): string {
  const attr = selector.match(/\[([^\]=]+)\]/)?.[1];
  return (attr ?? selector)
    .replace(/^sh-?/i, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase();
}

/** Whether a selector names the entry itself (and so owns the entry's docs page). */
function isPrimaryFor(comp: ComponentData, base: string): boolean {
  if (comp.kind === 'service') return false;
  const n = selectorStem(comp.selector);
  return n === base || n + 's' === base || n === base + 's' || base.endsWith('-' + n);
}

function attachDocs(comps: ComponentData[], entryDir: string) {
  const base = path.basename(entryDir).replace(/^ship-/, '');
  const docsDir = docsDirFor(base);
  if (!docsDir) return;
  const dir = path.basename(docsDir);
  const pages = docsPages(docsDir).map((f) => fs.readFileSync(f, 'utf-8'));
  const usage = pages.map(propertyViewerMarkdown).find(Boolean);
  const title = pages.map((p) => p.match(/<h1[^>]*>([^<]+)<\/h1>/)?.[1]?.trim()).find(Boolean);
  const keywords = new Set<string>();
  for (const page of pages) {
    const kw = page.match(/<!--\s*@keywords:?\s*(.*?)\s*-->/i);
    for (const k of kw?.[1]?.split(',') ?? []) if (k.trim()) keywords.add(k.trim().toLowerCase());
  }
  const category = docsCategories.get(dir);
  const examples = docsExamples(docsDir);

  const primaries = comps.filter((c) => isPrimaryFor(c, base));
  for (const comp of primaries) {
    if (usage) comp.usage = usage;
    if (keywords.size) comp.keywords = [...keywords];
    comp.docs = `/${dir}`;
    if (!comp.description && title) {
      const kw = [...keywords].filter((k) => k !== title.toLowerCase()).slice(0, 6);
      comp.description = `${title}${category ? ` (${category})` : ''}${kw.length ? `: ${kw.join(', ')}` : ''}.`;
    }
    for (const ex of examples) comp.examples.push(ex.ref);
  }
  if (primaries.length) return;

  // An entry without a primary element (a family like ship-layout or ship-block): every member shares the page's
  // keywords and docs link, and gets the examples that use it.
  for (const comp of comps) {
    if (!comp.selector.startsWith('sh-')) continue;
    if (keywords.size) comp.keywords = [...keywords];
    comp.docs = `/${dir}`;
    const uses = new RegExp(`<${comp.selector}[\\s>]`);
    for (const ex of examples) if (uses.test(ex.html)) comp.examples.push(ex.ref);
  }
}

// --- ShipConfig -----------------------------------------------------------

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

/** Every interface in ship-config.ts, and per `ShipConfig` key the component inputs that read it as their default. */
function shipConfigData(components: ComponentData[]): ConfigData {
  const sf = sourceFile(SHIP_CONFIG_FILE);
  const interfaces: Record<string, ConfigProp[]> = {};
  for (const stmt of sf.statements) {
    if (!ts.isInterfaceDeclaration(stmt)) continue;
    const ext = stmt.heritageClauses?.flatMap((h) => h.types.map((t) => t.getText(sf))) ?? [];
    const props: ConfigProp[] = ext.flatMap((e) => interfaces[e] ?? []);
    for (const m of stmt.members) {
      if (!ts.isPropertySignature(m) || !m.name) continue;
      const prop = {
        name: m.name.getText(sf),
        type: m.type?.getText(sf) ?? 'unknown',
        description: jsdoc(m) || undefined,
      };
      const i = props.findIndex((p) => p.name === prop.name);
      if (i >= 0) props[i] = { ...prop, description: prop.description ?? props[i]!.description };
      else props.push(prop);
    }
    interfaces[stmt.name.text] = props;
  }
  const usedBy = new Map<string, { selector: string; input: string }[]>();
  for (const c of components)
    for (const i of c.inputs) {
      const key = i.configKey?.split('.')[0];
      if (!key) continue;
      if (!usedBy.has(key)) usedBy.set(key, []);
      usedBy.get(key)!.push({ selector: c.selector, input: i.name });
    }
  return {
    file: path.relative(rootPath, SHIP_CONFIG_FILE),
    interfaces,
    keys: (interfaces['ShipConfig'] ?? []).map((k) => ({ ...k, usedBy: usedBy.get(k.name) ?? [] })),
  };
}

// --- Snippets -------------------------------------------------------------

function buildSnippet(comp: ComponentData, snippets: Record<string, Snippet>) {
  const selector = comp.selector;
  const isAttribute = selector.startsWith('[');
  const selectorBase = selector.replace(/[\[\]]/g, '');
  const tag = isAttribute ? (selector === '[shButton]' ? 'button' : 'div') : selector;

  snippets[`${comp.name}: Basic`] = {
    prefix: selectorBase,
    body: isAttribute ? [`<${tag} ${selectorBase}>$0</${tag}>`] : [`<${selectorBase}>$0</${selectorBase}>`],
    description: `Basic usage of ${comp.name}`,
  };

  const commonInputs = comp.inputs.filter((i) => ['color', 'variant', 'size', 'readonly'].includes(i.name));
  if (commonInputs.length > 0) {
    const attrs = commonInputs
      .map((i, idx) =>
        i.options && i.options.length > 0
          ? `${i.name}="\${${idx + 1}|${i.options.filter(Boolean).join(',')}|}"`
          : `[${i.name}]="\${${idx + 1}:${i.defaultValue || "''"}}"`
      )
      .join(' ');
    snippets[`${comp.name}: With Options`] = {
      prefix: `${selectorBase}-full`,
      body: isAttribute
        ? [`<${tag} ${selectorBase} ${attrs}>`, '  $0', `</${tag}>`]
        : [`<${selectorBase} ${attrs}>`, '  $0', `</${selectorBase}>`],
      description: `Full usage of ${comp.name} with common options`,
    };
  }
}

// --- Main -----------------------------------------------------------------

// --- Icons ---------------------------------------------------------------------

/** Words people search with → Phosphor icons that show it, best first. Phosphor's web package only carries names. */
const ICON_SYNONYMS: Record<string, string[]> = {
  close: ['x', 'x-circle', 'x-square'],
  cancel: ['x', 'x-circle', 'prohibit'],
  dismiss: ['x'],
  remove: ['x', 'minus', 'trash', 'minus-circle'],
  delete: ['trash', 'trash-simple', 'backspace'],
  bin: ['trash', 'trash-simple'],
  add: ['plus', 'plus-circle', 'plus-square'],
  new: ['plus', 'plus-circle', 'note-pencil'],
  create: ['plus', 'plus-circle', 'note-pencil'],
  done: ['check', 'check-circle', 'checks'],
  ok: ['check', 'check-circle'],
  success: ['check-circle', 'check'],
  tick: ['check', 'check-square'],
  checkmark: ['check', 'check-circle'],
  off: ['eye-slash', 'bell-slash', 'toggle-left', 'power'],
  on: ['toggle-right', 'power'],
  confirm: ['check', 'check-circle'],
  search: ['magnifying-glass', 'binoculars'],
  find: ['magnifying-glass'],
  zoom: ['magnifying-glass-plus', 'magnifying-glass-minus'],
  settings: ['gear', 'gear-six', 'sliders', 'sliders-horizontal'],
  preferences: ['gear', 'sliders-horizontal'],
  config: ['gear', 'sliders-horizontal'],
  cog: ['gear', 'gear-six'],
  options: ['dots-three', 'dots-three-vertical', 'sliders-horizontal'],
  more: ['dots-three', 'dots-three-vertical', 'dots-three-circle'],
  kebab: ['dots-three-vertical'],
  meatball: ['dots-three'],
  ellipsis: ['dots-three'],
  menu: ['list', 'dots-three-vertical'],
  hamburger: ['list'],
  edit: ['pencil', 'pencil-simple', 'note-pencil'],
  rename: ['pencil-simple', 'text-t'],
  write: ['pencil', 'note-pencil'],
  home: ['house', 'house-simple', 'house-line'],
  user: ['user', 'user-circle'],
  profile: ['user', 'user-circle', 'identification-card'],
  account: ['user-circle', 'user'],
  avatar: ['user-circle', 'user'],
  person: ['user'],
  people: ['users', 'users-three'],
  team: ['users', 'users-three', 'users-four'],
  group: ['users', 'users-three'],
  login: ['sign-in'],
  'log in': ['sign-in'],
  signin: ['sign-in'],
  logout: ['sign-out'],
  'log out': ['sign-out'],
  signout: ['sign-out'],
  exit: ['sign-out', 'door-open'],
  notification: ['bell', 'bell-ringing', 'bell-simple'],
  alert: ['bell', 'warning', 'warning-circle'],
  alarm: ['alarm', 'bell-ringing'],
  mute: ['bell-slash', 'speaker-slash', 'microphone-slash'],
  email: ['envelope', 'envelope-simple', 'at'],
  mail: ['envelope', 'envelope-simple', 'tray'],
  inbox: ['tray', 'envelope-open'],
  message: ['chat', 'chat-circle', 'chat-text', 'envelope'],
  comment: ['chat-circle', 'chat-teardrop', 'chat-centered-text'],
  conversation: ['chats', 'chat-dots'],
  send: ['paper-plane-right', 'paper-plane-tilt', 'paper-plane'],
  show: ['eye'],
  visible: ['eye'],
  view: ['eye'],
  hide: ['eye-slash', 'eye-closed'],
  hidden: ['eye-slash', 'eye-closed'],
  password: ['lock', 'key', 'password', 'eye'],
  secure: ['lock', 'shield-check'],
  security: ['shield', 'shield-check', 'lock'],
  private: ['lock', 'lock-simple'],
  locked: ['lock', 'lock-key'],
  unlock: ['lock-open', 'lock-simple-open'],
  permission: ['key', 'shield-check'],
  info: ['info'],
  information: ['info'],
  help: ['question', 'lifebuoy', 'info'],
  support: ['lifebuoy', 'headset', 'question'],
  faq: ['question'],
  error: ['warning-circle', 'x-circle', 'warning-octagon'],
  danger: ['warning', 'warning-octagon', 'skull'],
  caution: ['warning', 'warning-diamond'],
  date: ['calendar', 'calendar-blank'],
  schedule: ['calendar', 'calendar-check', 'clock'],
  event: ['calendar', 'calendar-star'],
  time: ['clock', 'timer', 'hourglass'],
  history: ['clock-counter-clockwise'],
  recent: ['clock-counter-clockwise', 'clock'],
  timer: ['timer', 'hourglass', 'clock-countdown'],
  save: ['floppy-disk', 'floppy-disk-back'],
  export: ['export', 'download-simple', 'upload-simple'],
  import: ['download-simple', 'upload-simple'],
  attach: ['paperclip'],
  attachment: ['paperclip', 'paperclip-horizontal'],
  url: ['link', 'link-simple'],
  hyperlink: ['link', 'link-simple'],
  unlink: ['link-break', 'link-simple-break'],
  external: ['arrow-square-out', 'arrow-up-right'],
  'open in new': ['arrow-square-out'],
  'external link': ['arrow-square-out', 'arrow-up-right'],
  duplicate: ['copy', 'copy-simple'],
  clone: ['copy', 'copy-simple'],
  paste: ['clipboard', 'clipboard-text'],
  like: ['heart', 'thumbs-up'],
  love: ['heart'],
  favorite: ['heart', 'star'],
  favourite: ['heart', 'star'],
  rating: ['star', 'star-half'],
  dislike: ['thumbs-down'],
  filter: ['funnel', 'funnel-simple', 'sliders-horizontal'],
  sort: ['sort-ascending', 'sort-descending', 'arrows-down-up'],
  order: ['sort-ascending', 'arrows-down-up'],
  reorder: ['dots-six-vertical', 'arrows-down-up'],
  drag: ['dots-six-vertical', 'dots-six', 'hand-grabbing'],
  handle: ['dots-six-vertical', 'dots-six'],
  grip: ['dots-six-vertical', 'dots-six'],
  refresh: ['arrow-clockwise', 'arrows-clockwise'],
  reload: ['arrow-clockwise', 'arrows-clockwise'],
  sync: ['arrows-clockwise', 'arrows-counter-clockwise'],
  undo: ['arrow-counter-clockwise', 'arrow-u-up-left'],
  redo: ['arrow-clockwise', 'arrow-u-up-right'],
  reset: ['arrow-counter-clockwise'],
  loading: ['spinner', 'spinner-gap', 'circle-notch'],
  loader: ['spinner', 'circle-notch'],
  busy: ['spinner', 'hourglass'],
  back: ['arrow-left', 'caret-left'],
  previous: ['caret-left', 'arrow-left'],
  prev: ['caret-left', 'arrow-left'],
  forward: ['arrow-right', 'caret-right'],
  next: ['caret-right', 'arrow-right'],
  chevron: ['caret-down', 'caret-right', 'caret-left', 'caret-up'],
  expand: ['caret-down', 'arrows-out', 'corners-out'],
  collapse: ['caret-up', 'arrows-in', 'corners-in'],
  dropdown: ['caret-down', 'caret-up-down'],
  fullscreen: ['corners-out', 'arrows-out'],
  minimize: ['corners-in', 'arrows-in', 'minus'],
  maximize: ['corners-out', 'arrows-out'],
  first: ['caret-double-left', 'caret-line-left'],
  last: ['caret-double-right', 'caret-line-right'],
  up: ['arrow-up', 'caret-up'],
  down: ['arrow-down', 'caret-down'],
  left: ['arrow-left', 'caret-left'],
  right: ['arrow-right', 'caret-right'],
  share: ['share-network', 'share', 'export'],
  print: ['printer'],
  photo: ['image', 'camera', 'images'],
  picture: ['image', 'images'],
  gallery: ['images', 'images-square'],
  video: ['video-camera', 'film-strip', 'play-circle'],
  movie: ['film-strip', 'film-slate'],
  music: ['music-note', 'music-notes'],
  audio: ['speaker-high', 'waveform', 'music-note'],
  volume: ['speaker-high', 'speaker-low', 'speaker-none'],
  sound: ['speaker-high', 'speaker-simple-high'],
  mic: ['microphone'],
  record: ['record', 'microphone'],
  call: ['phone', 'phone-call'],
  telephone: ['phone'],
  mobile: ['device-mobile'],
  tablet: ['device-tablet'],
  computer: ['desktop', 'laptop', 'monitor'],
  screen: ['monitor', 'desktop'],
  document: ['file', 'file-text', 'article'],
  doc: ['file-doc', 'file-text'],
  page: ['file', 'file-text'],
  files: ['files', 'folder'],
  directory: ['folder', 'folder-open'],
  pdf: ['file-pdf'],
  spreadsheet: ['file-xls', 'table', 'grid-nine'],
  csv: ['file-csv'],
  zip: ['file-zip', 'file-archive'],
  dashboard: ['squares-four', 'gauge', 'chart-bar'],
  apps: ['squares-four', 'dots-nine'],
  grid: ['squares-four', 'grid-four', 'grid-nine'],
  layout: ['layout', 'squares-four', 'sidebar'],
  sidebar: ['sidebar', 'sidebar-simple'],
  panel: ['sidebar', 'layout'],
  table: ['table', 'rows', 'columns'],
  analytics: ['chart-line', 'chart-bar', 'chart-pie'],
  statistics: ['chart-bar', 'chart-line', 'chart-pie'],
  stats: ['chart-bar', 'chart-line'],
  graph: ['chart-line', 'chart-bar'],
  report: ['chart-bar', 'file-text', 'presentation-chart'],
  trend: ['trend-up', 'trend-down', 'chart-line-up'],
  growth: ['trend-up', 'chart-line-up'],
  cart: ['shopping-cart', 'shopping-cart-simple'],
  basket: ['basket', 'shopping-cart'],
  bag: ['shopping-bag', 'handbag'],
  shop: ['storefront', 'shopping-bag'],
  store: ['storefront'],
  buy: ['shopping-cart', 'credit-card'],
  checkout: ['credit-card', 'shopping-cart'],
  payment: ['credit-card', 'money', 'wallet'],
  card: ['credit-card', 'identification-card'],
  price: ['tag', 'currency-dollar'],
  money: ['money', 'currency-dollar', 'coins'],
  cash: ['money', 'coins'],
  dollar: ['currency-dollar', 'currency-circle-dollar'],
  euro: ['currency-eur'],
  invoice: ['receipt', 'invoice'],
  bill: ['receipt'],
  discount: ['tag', 'percent', 'seal-percent'],
  coupon: ['ticket', 'tag'],
  label: ['tag', 'tag-simple'],
  category: ['tag', 'folder'],
  shipping: ['truck', 'package'],
  delivery: ['truck', 'package'],
  location: ['map-pin', 'map-pin-simple', 'navigation-arrow'],
  address: ['map-pin', 'address-book'],
  place: ['map-pin'],
  map: ['map-trifold', 'map-pin'],
  gps: ['navigation-arrow', 'crosshair'],
  web: ['globe', 'globe-simple', 'browser'],
  website: ['globe', 'browser'],
  internet: ['globe', 'wifi-high'],
  language: ['translate', 'globe'],
  i18n: ['translate'],
  locale: ['translate', 'globe'],
  wifi: ['wifi-high', 'wifi-slash'],
  offline: ['wifi-slash', 'cloud-slash'],
  online: ['wifi-high', 'globe'],
  upload: ['upload-simple', 'cloud-arrow-up', 'upload'],
  download: ['download-simple', 'cloud-arrow-down', 'download'],
  cloud: ['cloud', 'cloud-arrow-up'],
  server: ['hard-drives', 'database', 'cloud'],
  storage: ['database', 'hard-drives'],
  db: ['database'],
  code: ['code', 'code-simple', 'brackets-curly'],
  developer: ['code', 'terminal-window', 'brackets-angle'],
  console: ['terminal-window', 'terminal'],
  cli: ['terminal-window', 'terminal'],
  shell: ['terminal-window'],
  debug: ['bug', 'bug-beetle'],
  api: ['plugs-connected', 'brackets-curly'],
  integration: ['plugs-connected', 'puzzle-piece'],
  plugin: ['puzzle-piece', 'plug'],
  extension: ['puzzle-piece'],
  ai: ['sparkle', 'robot', 'magic-wand', 'brain'],
  magic: ['magic-wand', 'sparkle'],
  assistant: ['sparkle', 'robot'],
  bot: ['robot'],
  idea: ['lightbulb', 'lightbulb-filament'],
  tip: ['lightbulb'],
  dark: ['moon', 'moon-stars'],
  'dark mode': ['moon', 'circle-half'],
  light: ['sun', 'sun-dim'],
  'light mode': ['sun'],
  theme: ['palette', 'circle-half', 'moon'],
  color: ['palette', 'paint-brush', 'eyedropper', 'drop'],
  colour: ['palette', 'paint-brush', 'eyedropper', 'drop'],
  picker: ['eyedropper', 'eyedropper-sample'],
  brush: ['paint-brush', 'paint-brush-broad'],
  design: ['palette', 'pen-nib', 'paint-brush'],
  draw: ['pencil-line', 'pen-nib', 'scribble'],
  text: ['text-t', 'text-aa', 'article'],
  font: ['text-aa', 'text-t'],
  typography: ['text-aa', 'text-t'],
  bold: ['text-b'],
  italic: ['text-italic'],
  underline: ['text-underline'],
  strikethrough: ['text-strikethrough'],
  heading: ['text-h', 'text-h-one', 'text-h-two'],
  align: ['text-align-left', 'text-align-center', 'text-align-right'],
  quote: ['quotes'],
  'bullet list': ['list-bullets'],
  'numbered list': ['list-numbers'],
  checklist: ['list-checks', 'check-square'],
  todo: ['list-checks', 'check-square', 'check-circle'],
  task: ['check-square', 'list-checks', 'kanban'],
  board: ['kanban', 'squares-four'],
  note: ['note', 'note-pencil', 'notepad'],
  notes: ['notepad', 'note', 'notebook'],
  book: ['book', 'book-open'],
  docs: ['book-open', 'book-open-text', 'file-text'],
  documentation: ['book-open-text', 'book-open'],
  news: ['newspaper', 'newspaper-clipping'],
  blog: ['article', 'rss'],
  feed: ['rss', 'rss-simple'],
  pin: ['push-pin', 'map-pin'],
  archive: ['archive', 'box-arrow-down'],
  bookmark: ['bookmark', 'bookmark-simple'],
  later: ['bookmark-simple', 'clock'],
  flag: ['flag', 'flag-banner'],
  award: ['trophy', 'medal', 'crown'],
  premium: ['crown', 'star', 'diamond'],
  pro: ['crown', 'lightning'],
  achievement: ['trophy', 'medal'],
  gift: ['gift'],
  launch: ['rocket-launch', 'rocket'],
  start: ['play', 'rocket-launch'],
  play: ['play', 'play-circle'],
  pause: ['pause', 'pause-circle'],
  stop: ['stop', 'stop-circle'],
  skip: ['skip-forward', 'skip-back'],
  rewind: ['rewind', 'skip-back'],
  'fast forward': ['fast-forward', 'skip-forward'],
  power: ['power'],
  shutdown: ['power'],
  energy: ['lightning', 'battery-full'],
  battery: ['battery-full', 'battery-charging'],
  flash: ['lightning'],
  fast: ['lightning'],
  keyboard: ['keyboard'],
  shortcut: ['keyboard', 'command'],
  command: ['command'],
  enter: ['key-return', 'arrow-elbow-down-left'],
  return: ['key-return', 'arrow-u-up-left'],
  backspace: ['backspace'],
  qr: ['qr-code'],
  barcode: ['barcode'],
  scan: ['scan', 'qr-code', 'barcode'],
  fingerprint: ['fingerprint'],
  biometric: ['fingerprint', 'scan-smiley'],
  identity: ['identification-card', 'identification-badge'],
  id: ['identification-card', 'identification-badge'],
  contact: ['address-book', 'user', 'phone'],
  contacts: ['address-book', 'users'],
  company: ['buildings', 'building-office'],
  business: ['briefcase', 'buildings'],
  work: ['briefcase'],
  job: ['briefcase'],
  office: ['building-office', 'briefcase'],
  education: ['graduation-cap', 'book'],
  school: ['graduation-cap', 'student'],
  health: ['heartbeat', 'first-aid'],
  medical: ['first-aid', 'stethoscope', 'pill'],
  hospital: ['hospital', 'first-aid'],
  weather: ['cloud-sun', 'sun', 'cloud-rain'],
  rain: ['cloud-rain', 'umbrella'],
  temperature: ['thermometer', 'thermometer-simple'],
  travel: ['airplane', 'suitcase'],
  flight: ['airplane', 'airplane-takeoff'],
  car: ['car', 'car-simple'],
  food: ['fork-knife', 'hamburger'],
  restaurant: ['fork-knife'],
  coffee: ['coffee'],
  smile: ['smiley'],
  emoji: ['smiley', 'smiley-wink'],
  happy: ['smiley'],
  sad: ['smiley-sad'],
  feedback: ['chat-centered-text', 'smiley', 'thumbs-up'],
  social: ['share-network', 'users'],
  github: ['github-logo'],
  twitter: ['x-logo', 'twitter-logo'],
  google: ['google-logo'],
  apple: ['apple-logo'],
  microsoft: ['microsoft-outlook-logo', 'windows-logo'],
  windows: ['windows-logo'],
  linux: ['linux-logo'],
  android: ['android-logo'],
  angular: ['angular-logo'],
  slack: ['slack-logo'],
  discord: ['discord-logo'],
  youtube: ['youtube-logo'],
  instagram: ['instagram-logo'],
  facebook: ['facebook-logo'],
  linkedin: ['linkedin-logo'],
  accessibility: ['person-simple', 'wheelchair'],
  a11y: ['person-simple', 'wheelchair'],
  hash: ['hash'],
  hashtag: ['hash'],
  mention: ['at'],
  percent: ['percent'],
  calculator: ['calculator'],
  math: ['calculator', 'function', 'plus-minus'],
  infinity: ['infinity'],
  random: ['shuffle'],
  shuffle: ['shuffle'],
  repeat: ['repeat', 'arrows-clockwise'],
  loop: ['repeat'],
  swap: ['arrows-left-right', 'swap'],
  switch: ['toggle-left', 'toggle-right', 'swap'],
  toggle: ['toggle-left', 'toggle-right'],
  checkbox: ['check-square', 'square'],
  radio: ['radio-button', 'circle'],
  slider: ['sliders-horizontal'],
  crop: ['crop'],
  resize: ['resize', 'arrows-out-simple'],
  move: ['arrows-out-cardinal', 'hand-grabbing'],
  rotate: ['arrow-clockwise', 'device-rotate'],
  flip: ['flip-horizontal', 'flip-vertical'],
  layers: ['stack', 'stack-simple'],
  stack: ['stack'],
  frame: ['frame-corners'],
  focus: ['crosshair', 'frame-corners', 'target'],
  target: ['target', 'crosshair'],
  goal: ['target', 'flag-checkered'],
  finish: ['flag-checkered'],
  globe: ['globe'],
  world: ['globe', 'globe-hemisphere-west'],
  earth: ['globe-hemisphere-west'],
  network: ['share-network', 'graph', 'tree-structure'],
  tree: ['tree-structure', 'tree-view'],
  hierarchy: ['tree-structure', 'tree-view'],
  sitemap: ['tree-structure'],
  workflow: ['flow-arrow', 'git-branch'],
  git: ['git-branch', 'git-commit', 'git-merge', 'git-pull-request'],
  branch: ['git-branch'],
  merge: ['git-merge'],
  'pull request': ['git-pull-request'],
  version: ['git-commit', 'tag'],
  release: ['tag', 'rocket-launch'],
  deploy: ['rocket-launch', 'cloud-arrow-up'],
  build: ['hammer', 'wrench'],
  tool: ['wrench', 'toolbox', 'hammer'],
  tools: ['wrench', 'toolbox'],
  maintenance: ['wrench'],
  fix: ['wrench', 'bandaids'],
  admin: ['shield-star', 'user-gear', 'crown'],
  verified: ['seal-check', 'check-circle', 'shield-check'],
  badge: ['seal-check', 'medal'],
  approve: ['seal-check', 'check-circle', 'thumbs-up'],
  reject: ['x-circle', 'thumbs-down', 'prohibit'],
  block: ['prohibit', 'prohibit-inset'],
  ban: ['prohibit'],
  forbidden: ['prohibit'],
  disabled: ['prohibit', 'eye-slash'],
  empty: ['tray', 'circle-dashed', 'selection'],
  placeholder: ['image', 'circle-dashed', 'square'],
  broken: ['image-broken', 'link-break', 'heart-break'],
  status: ['circle', 'check-circle', 'warning-circle'],
  dot: ['dot', 'dot-outline', 'circle'],
  live: ['broadcast', 'record'],
  broadcast: ['broadcast', 'megaphone'],
  announcement: ['megaphone', 'megaphone-simple'],
  marketing: ['megaphone'],
  newsletter: ['envelope-simple', 'newspaper'],
  subscribe: ['bell-ringing', 'envelope-simple'],
  key: ['key'],
  token: ['key', 'coin'],
  license: ['certificate', 'scroll'],
  certificate: ['certificate', 'seal-check'],
  legal: ['scales', 'gavel'],
  terms: ['scroll', 'file-text'],
  privacy: ['shield', 'lock', 'eye-slash'],
  cookie: ['cookie'],
  building: ['buildings', 'building'],
  bank: ['bank'],
  finance: ['bank', 'chart-line-up', 'wallet'],
  wallet: ['wallet'],
  crypto: ['currency-btc', 'currency-eth'],
  bitcoin: ['currency-btc'],
  presentation: ['presentation', 'presentation-chart'],
  slides: ['presentation'],
  calendar: ['calendar', 'calendar-blank'],
  clock: ['clock'],
  watch: ['watch', 'eye'],
  camera: ['camera'],
  webcam: ['webcam', 'video-camera'],
  meeting: ['video-camera', 'users-three'],
  stream: ['broadcast', 'video-camera'],
  headphones: ['headphones'],
  speaker: ['speaker-high'],
  game: ['game-controller'],
  sport: ['soccer-ball', 'basketball'],
  pet: ['paw-print', 'dog', 'cat'],
  plant: ['plant', 'leaf'],
  nature: ['leaf', 'tree'],
  eco: ['leaf', 'recycle'],
  recycle: ['recycle'],
  fire: ['fire', 'flame'],
  hot: ['fire'],
  trending: ['fire', 'trend-up'],
  cold: ['snowflake'],
  water: ['drop'],
  sparkle: ['sparkle'],
  wand: ['magic-wand'],
};

interface IconData {
  /** `@phosphor-icons/web` version the names come from. */
  phosphor: string;
  /** Suffixes `<sh-icon>` accepts after a name: `heart-bold`. No suffix is the regular weight. */
  weights: string[];
  /** Canonical name → Phosphor's alias names. */
  icons: Record<string, string[]>;
  /** Common UI word → icons that show it, best first: `delete` → trash, trash-simple, backspace. */
  synonyms: Record<string, string[]>;
  /** Names with no regular-weight ligature (`x`): they render only with a weight suffix, e.g. `x-bold`. */
  noRegular: string[];
}

/**
 * Every icon `<sh-icon>` can render: the ligature names of the regular Phosphor set, which ship-fg subsets into the
 * font. Aliases (`caduceus` for `asclepius`) only exist as CSS classes, not ligatures, so they are search terms.
 */
function iconData(): IconData | undefined {
  const selection = path.join(PHOSPHOR_DIR, 'src/regular/selection.json');
  if (!fs.existsSync(selection)) {
    console.warn(`Phosphor icons not found at ${selection}; skipping ${ICONS_FILE_NAME}.`);
    return undefined;
  }
  const phosphor = JSON.parse(fs.readFileSync(path.join(PHOSPHOR_DIR, 'package.json'), 'utf-8')).version;
  const parsed = JSON.parse(fs.readFileSync(selection, 'utf-8')) as {
    icons: { properties: { name: string; ligatures?: string } }[];
  };
  const icons: Record<string, string[]> = {};
  const noRegular: string[] = [];
  for (const icon of parsed.icons) {
    const [name, ...aliases] = icon.properties.name.split(',').map((s) => s.trim());
    if (!name) continue;
    icons[name] = aliases.filter(Boolean);
    if (!icon.properties.ligatures) noRegular.push(name);
  }
  const synonyms: Record<string, string[]> = {};
  for (const [word, names] of Object.entries(ICON_SYNONYMS)) {
    const known = names.filter((name) => {
      if (!icons[name]) console.warn(`Icon synonym "${word}" → unknown Phosphor icon "${name}".`);
      return !!icons[name];
    });
    if (known.length) synonyms[word] = known;
  }
  const sorted = Object.fromEntries(Object.entries(icons).sort(([a], [b]) => a.localeCompare(b)));
  return {
    phosphor,
    weights: ['thin', 'light', 'bold', 'fill', 'duotone'],
    icons: sorted,
    synonyms,
    noRegular: noRegular.sort(),
  };
}

function scan() {
  const known = parseKnownTypes();
  const components: ComponentData[] = [];
  const snippets: Record<string, Snippet> = {};

  const entryDirs = fs
    .readdirSync(SHIP_UI)
    .map((d) => path.join(SHIP_UI, d))
    .filter((p) => fs.statSync(p).isDirectory() && fs.existsSync(path.join(p, 'public-api.ts')));

  for (const entryDir of entryDirs) {
    const entryComps: ComponentData[] = [];
    for (const file of publicFiles(entryDir)) {
      const src = fs.readFileSync(file, 'utf-8');
      const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);
      for (const stmt of sf.statements) {
        if (!ts.isClassDeclaration(stmt)) continue;
        const comp = extractClass(stmt, sf, file, entryDir, known);
        if (comp) entryComps.push(comp);
      }
    }
    attachDocs(entryComps, entryDir);
    for (const comp of entryComps) buildSnippet(comp, snippets);
    components.push(...entryComps);
  }

  components.sort((a, b) => a.selector.localeCompare(b.selector));

  components.push({
    name: 'GlobalVariables',
    selector: 'global-variables',
    kind: 'service',
    path: path.relative(rootPath, VARIABLES_FILE),
    description: 'Global CSS variables for ShipUI including colors, typography, and spacing.',
    inputs: [],
    outputs: [],
    methods: [],
    cssVariables: scssVars(VARIABLES_FILE),
    examples: [],
  });
  components.push({
    name: 'SheetVariables',
    selector: 'sheet-variables',
    kind: 'service',
    path: path.relative(rootPath, SHEET_FILE),
    description:
      'Common CSS variables for components using the "sh-sheet" class. These variables control background, border, and color scales for different variants.',
    inputs: [],
    outputs: [],
    methods: [],
    cssVariables: scssVars(SHEET_FILE),
    examples: [],
  });

  const config = shipConfigData(components);
  const icons = iconData();
  const examples = Object.fromEntries([...exampleSources].sort(([a], [b]) => a.localeCompare(b)));
  for (const out of new Set([OUTPUT_FILE, LOCAL_OUTPUT])) {
    fs.writeFileSync(out, JSON.stringify(components, null, 2));
    fs.writeFileSync(path.join(path.dirname(out), EXAMPLES_FILE_NAME), JSON.stringify(examples, null, 2));
    fs.writeFileSync(path.join(path.dirname(out), CONFIG_FILE_NAME), JSON.stringify(config, null, 2));
    // Compact: it ships in the package and is only read by the MCP server and ship-lint.
    if (icons) fs.writeFileSync(path.join(path.dirname(out), ICONS_FILE_NAME), JSON.stringify(icons));
  }
  fs.writeFileSync(SNIPPETS_FILE, JSON.stringify(snippets, null, 2));
  if (SNIPPETS_FILE !== PACKAGE_SNIPPETS) fs.writeFileSync(PACKAGE_SNIPPETS, JSON.stringify(snippets, null, 2));
  console.log(`Scanned ${components.length} components (${entryDirs.length} entry points).`);
  if (icons) console.log(`Indexed ${Object.keys(icons.icons).length} Phosphor ${icons.phosphor} icons.`);
  console.log(`Generated metadata in ${OUTPUT_FILE}`);
  console.log(`Generated snippets in ${SNIPPETS_FILE} and ${PACKAGE_SNIPPETS}`);
}

scan();
