/**
 * Smoke test for the bundled MCP server: starts the built binary under node, speaks JSON-RPC over stdio and
 * checks that it actually serves component data, plus a few invariants of the generated metadata.
 *
 *   bun mcp-server/smoke.ts [path/to/bin/mcp/index.js]
 *
 * Defaults to the in-repo build (projects/ship-ui/bin/mcp/index.js); CI also runs it against dist/ship-ui so the
 * published package layout (bin/mcp → assets/mcp) is exercised.
 */
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.resolve(process.argv[2] ?? path.join(root, 'projects/ship-ui/bin/mcp/index.js'));

const child = spawn('node', [bin], { stdio: ['pipe', 'pipe', 'pipe'] });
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
function rpc(method: string, params: unknown): Promise<any> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${method} timed out\n${stderr}`)), 10_000);
    pending.set(id, (msg) => {
      clearTimeout(timer);
      msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result);
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}
async function tool(name: string, args: Record<string, unknown> = {}) {
  const res = await rpc('tools/call', { name, arguments: args });
  const text: string = res.content?.[0]?.text ?? '';
  if (res.isError) throw new Error(`${name}: ${text}`);
  return text;
}

const failures: string[] = [];
function check(ok: unknown, label: string) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) failures.push(label);
}

try {
  await rpc('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'ship-mcp-smoke', version: '1' },
  });

  const firstHit: Record<string, string> = {
    button: '[shButton]',
    'date picker': 'sh-datepicker',
    toast: 'sh-alert',
    autocomplete: 'sh-select',
    sidebar: 'sh-sidenav',
    dropdown: 'sh-select',
    modal: 'sh-dialog',
    datepiker: 'sh-datepicker', // typo
    checkbox: 'sh-checkbox',
    switch: 'sh-toggle',
  };
  for (const [query, expected] of Object.entries(firstHit)) {
    const hits = JSON.parse(await tool('search_components', { query }));
    check(
      hits[0]?.selector === expected,
      `search "${query}" ranks ${expected} first (got ${hits[0]?.selector ?? 'nothing'})`
    );
  }
  const limited = JSON.parse(await tool('search_components', { query: 'video', limit: 3 }));
  check(limited.length === 3 && limited[0].matchedOn?.length, 'search honours limit and reports matchedOn');

  for (const form of ['shButton', '[shButton]', 'button', 'ShipButton']) {
    const c = JSON.parse(await tool('get_component_details', { selector: form, sections: ['api'] }));
    check(c.selector === '[shButton]', `get_component_details resolves "${form}"`);
  }
  for (const form of ['select', 'ShipSelect', 'sh-select']) {
    const c = JSON.parse(await tool('get_component_details', { selector: form, sections: ['api'] }));
    check(c.selector === 'sh-select', `get_component_details resolves "${form}"`);
  }

  const select = JSON.parse(await tool('get_component_details', { selector: 'sh-select' }));
  check(
    select.description && !select.description.includes('\n') && !select.description.startsWith('#'),
    'sh-select description is one line'
  );
  check(select.usage?.includes('Options'), 'sh-select carries the docs usage notes');
  check(select.keywords?.length, 'sh-select has keywords');
  check(
    select.examples?.length && select.examples.every((e: unknown) => typeof e === 'string'),
    'sh-select lists example names'
  );
  for (const s of ['sh-table', 'sh-select']) {
    const bytes = (await tool('get_component_details', { selector: s })).length;
    check(bytes < 20_000, `${s} details stay small (${bytes} bytes)`);
  }
  for (const s of ['sh-checkbox', 'sh-radio', 'sh-bl-hero', 'sh-lo-page']) {
    const c = JSON.parse(await tool('get_component_details', { selector: s, sections: ['usage'] }));
    check(c.keywords?.length, `${s} has docs keywords`);
  }

  const tabs = JSON.parse(await tool('get_component_details', { selector: 'sh-tabs' }));
  check(
    tabs.inputs.some((i: any) => i.name === 'value' && i.twoWay),
    'sh-tabs inherits the `value` model from ShipSelectionGroup'
  );
  check(
    tabs.outputs.some((o: any) => o.name === 'valueChange'),
    'sh-tabs lists the implicit valueChange output'
  );

  const button = JSON.parse(await tool('get_component_details', { selector: '[shButton]' }));
  check(
    button.inputs.some((i: any) => i.name === 'color' && i.configKey === 'button.color'),
    '[shButton] color default is read from ShipConfig (button.color)'
  );
  check(
    !button.cssVariables.some((v: any) => /#\{/.test(v.defaultValue ?? '')),
    '[shButton] CSS variable defaults contain no raw SCSS interpolation'
  );

  const hero = JSON.parse(await tool('get_component_examples', { selector: 'sh-bl-hero' }));
  check(
    hero.some((e: any) => e.html && e.ts),
    'get_component_examples returns sh-bl-hero source'
  );
  const one = JSON.parse(await tool('get_component_examples', { selector: 'sh-select', name: select.examples[0] }));
  check(one.name === select.examples[0] && one.html, 'get_component_examples returns one example by name');

  const list = await tool('list_components');
  check(
    /## @ship-ui\/core\/ship-block/.test(list) && list.includes('`sh-select`'),
    'list_components groups by package'
  );

  const vars = JSON.parse(await tool('search_css_variables', { component: 'select' }));
  check(
    vars.results.some((v: any) => v.name === '--select-miw' && v.defaultValue === '13.125rem'),
    'search_css_variables lists sh-select vars with resolved defaults'
  );
  const hover = JSON.parse(await tool('search_css_variables', { query: 'bg-h', component: 'sheet' }));
  check(
    hover.results.some((v: any) => v.name === '--sheet-bg-h'),
    'search_css_variables matches by name'
  );

  const config = JSON.parse(await tool('get_ship_config', { key: 'button' }));
  check(
    config.keys[0]?.usedBy?.some((u: any) => u.selector === '[shButton]' && u.input === 'color') &&
      config.interfaces.ShipComponentConfig,
    'get_ship_config maps button to [shButton] inputs'
  );

  const migration = await tool('get_migration_guide', { fromVersion: '0.26.5' });
  check(migration.includes('v0.27.0') && !migration.includes('v0.26.0'), 'get_migration_guide filters by fromVersion');

  // Slots and markers: where projected children go.
  const chat = JSON.parse(await tool('get_component_details', { selector: 'sh-chat', sections: ['slots'] }));
  check(chat.slots?.includes('sh-chip, [footer]') && chat.slotsHint, 'get_component_details lists sh-chat slots');
  const sortable = JSON.parse(await tool('get_component_details', { selector: 'shSortable', sections: ['slots'] }));
  check(sortable.markers?.includes('sort-handle'), 'get_component_details lists the [shSortable] sort-handle marker');

  // validate_template: catches the usual agent mistakes, passes a correct template.
  const tools = await rpc('tools/list', {});
  check(
    tools.tools.every((t: any) => t.annotations?.readOnlyHint === true),
    'every tool is annotated read-only'
  );
  const bad = await tool('validate_template', {
    html: [
      '<sh-buton>Go</sh-buton>',
      '<button shButton variant="fancy">Go</button>',
      '<sh-select [placeholdr]="x" [(value)]="v"></sh-select>',
      '<sh-card color="primary"></sh-card>',
      '<span shTooltp="Hi">?</span>',
    ].join('\n'),
    ts: '@Component({ imports: [ShipButton] })',
  });
  for (const [needle, label] of [
    ['shButton is a directive', 'unknown element points at the directive'],
    ['"fancy" is not a valid variant', 'invalid option value'],
    ['Did you mean [placeholder]', 'unknown input with suggestion'],
    ['needs a model input', 'two-way binding on a non-model input'],
    ['removed from <sh-card> in 0.26.0', 'input removed by a migration'],
    ['Did you mean "shTooltip"', 'unknown directive with suggestion'],
    ['ShipSelect is used but not in imports', 'missing import'],
  ] as const) {
    check(bad.includes(needle), `validate_template: ${label}`);
  }
  const good = await tool('validate_template', {
    html: [
      '<button shButton variant="raised" color="primary">Save</button>',
      '<sh-form-field>',
      '  <label>Name</label>',
      '  <sh-icon prefix>user</sh-icon>',
      '  <input [(ngModel)]="name" />',
      '</sh-form-field>',
      '<ul shSortable><li draggable="true"><sh-icon sort-handle>dots-six</sh-icon></li></ul>',
    ].join('\n'),
    ts: '@Component({ imports: [ShipButton, ShipFormField, ShipIcon, ShipSortable, FormsModule] })',
  });
  check(
    good.startsWith('No errors') && !/warning/.test(good.split('\n')[0]!),
    `validate_template passes a correct template${good.startsWith('No errors') ? '' : `: ${good}`}`
  );

  // search_icons: real Phosphor names for <sh-icon>, from names, aliases, UI words and typos.
  const iconFirst: Record<string, string> = {
    trash: 'trash', // exact
    delete: 'trash', // UI synonym
    settings: 'gear',
    close: 'x',
    search: 'magnifying-glass',
    home: 'house',
    caduceus: 'asclepius', // Phosphor alias
    'arrow left': 'arrow-left',
    'magnifying glass': 'magnifying-glass',
    'user-circle': 'user-circle',
    calender: 'calendar', // typo
    '<sh-icon>heart</sh-icon>': 'heart',
  };
  for (const [query, expected] of Object.entries(iconFirst)) {
    const hits = JSON.parse(await tool('search_icons', { query }));
    check(
      hits[0]?.name === expected,
      `search_icons "${query}" ranks ${expected} first (got ${hits[0]?.name ?? 'nothing'})`
    );
  }
  const bold = JSON.parse(await tool('search_icons', { query: 'heart', weight: 'bold', limit: 3 }));
  check(
    bold.length === 3 && bold[0].markup === '<sh-icon>heart-bold</sh-icon>' && bold[0].matchedOn?.length,
    'search_icons honours limit and weight and returns <sh-icon> markup'
  );
  const suffixed = JSON.parse(await tool('search_icons', { query: 'heart fill' }));
  check(suffixed[0]?.markup === '<sh-icon>heart-fill</sh-icon>', 'search_icons reads a weight from the query');
  const x = JSON.parse(await tool('search_icons', { query: 'x' }));
  check(
    x[0]?.markup === '<sh-icon>x-bold</sh-icon>' && x[0].note,
    'search_icons never returns the glyph-less regular x'
  );
  const noIcon = await tool('search_icons', { query: 'zzqqxx' });
  check(noIcon.startsWith('No Phosphor icon'), 'search_icons says when nothing matches');
  const iconTool = tools.tools.find((t: any) => t.name === 'search_icons');
  check(
    iconTool?.annotations?.readOnlyHint === true && iconTool.annotations.openWorldHint === false,
    'search_icons is annotated read-only and closed-world'
  );
  check((await tool('get_icon_guide')).includes('search_icons'), 'get_icon_guide points at search_icons');
  const icons = await tool('validate_template', {
    html: '<sh-icon>trsh</sh-icon>\n<sh-icon>gear-bold</sh-icon>\n<sh-icon>{{ name() }}</sh-icon>\n<sh-icon>x</sh-icon>',
  });
  check(
    icons.startsWith('No errors') &&
      icons.includes('Did you mean "trash"') &&
      icons.includes('"x-bold"') &&
      !icons.includes('gear-bold'),
    'validate_template warns about unknown static icon names only'
  );

  const init = await rpc('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'smoke', version: '1' },
  });
  check(
    /^\d+\.\d+\.\d+/.test(init.serverInfo?.version) && init.serverInfo.version !== '1.0.0',
    `server version comes from package.json (${init.serverInfo?.version})`
  );

  // Every concrete variable a guide names must exist in the scanned stylesheets (ranges like `--c-1` … are expanded
  // by the scan, wildcard prefixes like `--btn-*` and placeholders like `--<palette>-c8` are skipped).
  const resources = await rpc('resources/list', {});
  const known = new Set<string>();
  for (const r of resources.resources) {
    const c = JSON.parse((await rpc('resources/read', { uri: r.uri })).contents[0].text);
    for (const v of c.cssVariables) known.add(v.name);
  }
  for (let i = 1; i <= 12; i++) known.add(`--c-${i}`);
  for (const v of ['--c-g2', '--c-g3', '--c-c8']) known.add(v); // set per colour class at runtime
  for (const guide of ['get_design_tokens', 'get_css_variable_abbreviations']) {
    const text = await tool(guide);
    const named = [
      ...new Set(
        [...text.matchAll(/--[a-z][\w-]*[\w]/gi)].filter((m) => text[m.index! + m[0].length] !== '-').map((m) => m[0])
      ),
    ].filter((n) => !text.includes(`${n}-*`) && !text.includes(`${n}-<`) && !/^--\[/.test(n));
    const missing = named.filter((n) => !known.has(n));
    check(
      !missing.length,
      `${guide} names only existing variables${missing.length ? ` (missing: ${missing.join(', ')})` : ''}`
    );
  }
} catch (e) {
  failures.push(String(e));
  console.error(e);
} finally {
  child.kill();
}

if (failures.length) {
  console.error(`\n${failures.length} smoke check(s) failed for ${bin}`);
  process.exit(1);
}
console.log(`\nMCP smoke test passed for ${bin}`);
