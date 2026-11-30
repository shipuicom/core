// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { validateTemplate, type TemplateComponent } from './validate-template';

const COLORS = ['primary', 'accent', 'warn', 'error', 'success', ''];
const components: TemplateComponent[] = [
  {
    name: 'ShipButton',
    selector: '[shButton]',
    package: '@ship-ui/core/ship-button',
    kind: 'directive',
    inputs: [
      { name: 'color', options: COLORS },
      { name: 'variant', options: ['simple', 'outlined', 'flat', 'raised', ''] },
    ],
    outputs: [],
  },
  {
    name: 'ShipSelect',
    selector: 'sh-select',
    package: '@ship-ui/core/ship-select',
    kind: 'component',
    slots: ['label', '[prefix]', 'input'],
    inputs: [{ name: 'value' }, { name: 'placeholder' }, { name: 'isOpen', twoWay: true }],
    outputs: [{ name: 'isOpenChange' }, { name: 'cleared' }],
  },
  {
    name: 'ShipIcon',
    selector: 'sh-icon',
    package: '@ship-ui/core/ship-icon',
    kind: 'component',
    inputs: [{ name: 'size', options: ['small', 'large', ''] }],
    outputs: [],
  },
  {
    name: 'ShipCard',
    selector: 'sh-card',
    package: '@ship-ui/core/ship-card',
    kind: 'component',
    inputs: [{ name: 'variant', options: ['type-b', ''] }],
    outputs: [],
  },
  {
    name: 'ShipTable',
    selector: 'sh-table',
    package: '@ship-ui/core/ship-table',
    kind: 'component',
    inputs: [{ name: 'data', required: true }],
    outputs: [],
  },
  {
    name: 'ShipSortable',
    selector: '[shSortable]',
    package: '@ship-ui/core/ship-sortable',
    kind: 'directive',
    markers: ['sort-handle'],
    inputs: [{ name: 'shSortableAxis', options: ['x', 'y'] }],
    outputs: [],
  },
  { name: 'ShipTooltip', selector: '[shTooltip]', kind: 'directive', inputs: [{ name: 'shTooltip' }], outputs: [] },
];

const messages = (html: string, ts?: string) => {
  const r = validateTemplate(html, components, { ts });
  return { errors: r.errors.map((e) => e.message), warnings: r.warnings.map((w) => w.message), report: r };
};

describe('validateTemplate', () => {
  it('passes a correct template', () => {
    const { report } = messages(
      `<button shButton variant="raised" [color]="'primary'">Save</button>
       <sh-select [value]="'id'" placeholder="Pick" [(isOpen)]="open" (cleared)="reset()" (click)="x()" class="wide">
         <sh-icon prefix size="small">user</sh-icon>
         <input />
       </sh-select>
       <ul shSortable shSortableAxis="y"><li><sh-icon sort-handle>dots</sh-icon></li></ul>
       <sh-table [data]="rows" />`,
      '@Component({ imports: [ShipButton, ShipSelect, ShipIcon, ShipSortable, ShipTable] })'
    );
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.used.map((u) => u.name).sort()).toEqual([
      'ShipButton',
      'ShipIcon',
      'ShipSelect',
      'ShipSortable',
      'ShipTable',
    ]);
  });

  it('reports unknown elements, pointing directives at a native host', () => {
    expect(messages('<sh-buton>Go</sh-buton>').errors[0]).toContain('shButton is a directive');
    expect(messages('<sh-selct></sh-selct>').errors[0]).toContain('Did you mean <sh-select>?');
  });

  it('skips elements the project defines', () => {
    const r = validateTemplate('<sh-my-widget foo="1" />', components, { localElements: new Set(['sh-my-widget']) });
    expect(r.errors).toEqual([]);
  });

  it('reports unknown sh* directives with a suggestion', () => {
    expect(messages('<span shTooltp="Hi"></span>').errors[0]).toContain('Did you mean "shTooltip"');
  });

  it('checks option values on static and literal bindings, not on dynamic ones', () => {
    expect(messages('<button shButton variant="fancy"></button>').errors[0]).toContain(
      '"fancy" is not a valid variant'
    );
    expect(messages(`<button shButton [color]="'pink'"></button>`).errors[0]).toContain('"pink" is not a valid color');
    expect(messages('<button shButton [color]="c"></button>').errors).toEqual([]);
    expect(messages('<sh-icon size="{{ s }}"></sh-icon>').errors).toEqual([]);
  });

  it('reports unknown inputs with a suggestion and allows Angular directives', () => {
    expect(messages('<sh-select [placeholdr]="x"></sh-select>').errors[0]).toContain('Did you mean [placeholder]?');
    expect(messages('<sh-select [(ngModel)]="v" [ngClass]="c" [class.open]="o"></sh-select>').errors).toEqual([]);
  });

  it('rejects two-way bindings on inputs without a change output', () => {
    expect(messages('<sh-select [(value)]="v"></sh-select>').errors[0]).toContain('needs a model input');
  });

  it('warns about unknown outputs and plain attributes', () => {
    expect(messages('<sh-select (opend)="x()"></sh-select>').warnings[0]).toContain('no output "opend"');
    expect(messages('<sh-select min="1"></sh-select>').warnings[0]).toContain('no input or slot "min"');
    expect(messages('<sh-select id="a" aria-label="b" data-x="c"></sh-select>').warnings).toEqual([]);
  });

  it('reports missing required inputs', () => {
    expect(messages('<sh-table></sh-table>').errors[0]).toContain('requires the "data" input');
  });

  it('applies migration rules: removed inputs and renamed tags', () => {
    expect(messages('<sh-card color="primary"></sh-card>').errors[0]).toContain('removed from <sh-card> in 0.26.0');
    expect(messages('<ship-theme-toggle />').errors[0]).toContain('renamed to <sh-theme-toggle>');
  });

  it('checks imports when the TypeScript is given', () => {
    const { errors } = messages(
      '<sh-select></sh-select><button shButton></button>',
      '@Component({ imports: [ShipButton] })'
    );
    expect(errors).toEqual([
      expect.stringContaining(
        "ShipSelect is used but not in imports. Add `import { ShipSelect } from '@ship-ui/core/ship-select';`"
      ),
    ]);
  });

  it('ignores comments and interpolations, and reports line numbers', () => {
    const r = validateTemplate('<!-- <sh-nope> -->\n{{ a < b }}\n\n<sh-nope></sh-nope>', components);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]!.line).toBe(4);
  });
});
