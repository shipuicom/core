// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { splitIconName, validateTemplate, type IconSet, type TemplateComponent } from './validate-template';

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

  describe('icons', () => {
    const icons: IconSet = {
      weights: ['thin', 'light', 'bold', 'fill', 'duotone'],
      icons: { trash: [], gear: [], 'arrow-left': [], x: [], asclepius: ['caduceus'] },
      noRegular: ['x'],
      synonyms: { help: ['gear'] },
    };
    const warn = (html: string) => validateTemplate(html, components, { icons }).warnings.map((w) => w.message);

    it('splits a weight suffix off an icon name', () => {
      expect(splitIconName('gear-bold', icons.weights)).toEqual({ name: 'gear', weight: 'bold' });
      expect(splitIconName('arrow-left', icons.weights)).toEqual({ name: 'arrow-left' });
    });

    it('accepts known names with or without a weight', () => {
      expect(
        warn('<sh-icon>trash</sh-icon><sh-icon size="small">gear-bold</sh-icon>\n<sh-icon> arrow-left-fill </sh-icon>')
      ).toEqual([]);
    });

    it('warns about an unknown static name, with a suggestion and the line', () => {
      const r = validateTemplate('<div>\n  <sh-icon>trsh-bold</sh-icon>\n</div>', components, { icons });
      expect(r.valid).toBe(true);
      expect(r.errors).toEqual([]);
      expect(r.warnings).toHaveLength(1);
      expect(r.warnings[0]!.line).toBe(2);
      expect(r.warnings[0]!.message).toContain('Did you mean "trash-bold"?');
    });

    it('suggests from the synonyms first', () => {
      expect(warn('<sh-icon>help-fill</sh-icon>')).toEqual([expect.stringContaining('Did you mean "gear-fill"?')]);
    });

    it('warns that an alias is not a ligature', () => {
      expect(warn('<sh-icon>caduceus</sh-icon>')).toEqual([expect.stringContaining('Unknown icon "caduceus"')]);
    });

    it('warns about a name with no regular glyph', () => {
      expect(warn('<sh-icon>x</sh-icon><sh-icon>x-bold</sh-icon>')).toEqual([expect.stringContaining('"x-bold"')]);
    });

    it('skips dynamic content, comments and bound content', () => {
      expect(
        warn(
          [
            '<sh-icon>{{ icon() }}</sh-icon>',
            '<sh-icon>{{ open ? "caret-up" : "nope" }}</sh-icon>',
            '<!-- <sh-icon>nope</sh-icon> -->',
            '<sh-icon [textContent]="name">nope</sh-icon>',
            '<sh-icon>@if (a) { nope }</sh-icon>',
          ].join('\n')
        )
      ).toEqual([]);
    });

    it('does nothing without icon data', () => {
      expect(validateTemplate('<sh-icon>nope</sh-icon>', components).warnings).toEqual([]);
    });
  });
});
