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

  const search = JSON.parse(await tool('search_components', { query: 'button' }));
  check(search.some((c: any) => c.selector === '[shButton]'), `search "button" finds [shButton] (${search.length} results)`);

  const select = JSON.parse(await tool('get_component_details', { selector: 'sh-select' }));
  check(select.description, 'sh-select has a description');
  check(select.keywords?.length, 'sh-select has keywords');
  check(select.examples?.length, 'sh-select has examples');

  const tabs = JSON.parse(await tool('get_component_details', { selector: 'sh-tabs' }));
  check(
    tabs.inputs.some((i: any) => i.name === 'value' && i.twoWay),
    'sh-tabs inherits the `value` model from ShipSelectionGroup'
  );
  check(tabs.outputs.some((o: any) => o.name === 'valueChange'), 'sh-tabs lists the implicit valueChange output');

  const button = JSON.parse(await tool('get_component_details', { selector: '[shButton]' }));
  check(
    button.inputs.some((i: any) => i.name === 'color' && i.configKey === 'button.color'),
    '[shButton] color default is read from ShipConfig (button.color)'
  );
  check(
    !button.cssVariables.some((v: any) => /#\{/.test(v.defaultValue ?? '')),
    '[shButton] CSS variable defaults contain no raw SCSS interpolation'
  );

  const hero = JSON.parse(await tool('get_component_details', { selector: 'sh-bl-hero' }));
  check(hero.examples.some((e: any) => e.html), 'sh-bl-hero examples resolve to source');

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
    const named = [...new Set([...text.matchAll(/--[a-z][\w-]*[\w]/gi)].filter((m) => text[m.index! + m[0].length] !== '-').map((m) => m[0]))].filter(
      (n) => !text.includes(`${n}-*`) && !text.includes(`${n}-<`) && !/^--\[/.test(n)
    );
    const missing = named.filter((n) => !known.has(n));
    check(!missing.length, `${guide} names only existing variables${missing.length ? ` (missing: ${missing.join(', ')})` : ''}`);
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
