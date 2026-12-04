/**
 * Smoke test for HTTP mode: starts the built binary with `--http --port 0` under node, speaks MCP Streamable HTTP
 * to it and runs the core checks (tools/list, search_components, validate_template) plus the HTTP plumbing
 * (health, CORS, method/body/rate limits).
 *
 *   bun mcp-server/smoke-http.ts [path/to/bin/mcp/index.js]
 */
import { spawn, type ChildProcess } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.resolve(process.argv[2] ?? path.join(root, 'projects/ship-ui/bin/mcp/index.js'));
const children: ChildProcess[] = [];

/** Starts `ship-mcp --http` on a free port and resolves its base URL once it is listening. */
function start(env: Record<string, string> = {}): Promise<string> {
  const child = spawn('node', [bin, '--http', '--port', '0'], {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, ...env },
  });
  children.push(child);
  let stderr = '';
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not start\n${stderr}`)), 10_000);
    child.stderr!.on('data', (d) => {
      stderr += d;
      const m = stderr.match(/listening on (http:\/\/\S+)\/mcp/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]!);
      }
    });
    child.on('exit', (code) => reject(new Error(`server exited (${code})\n${stderr}`)));
  });
}

const failures: string[] = [];
function check(ok: unknown, label: string) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) failures.push(label);
}

let nextId = 1;
function post(base: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${base}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'Mcp-Protocol-Version': '2025-06-18',
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}
async function rpc(base: string, method: string, params: unknown = {}): Promise<any> {
  const res = await post(base, { jsonrpc: '2.0', id: nextId++, method, params });
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status} ${await res.text()}`);
  const msg: any = await res.json();
  if (msg.error) throw new Error(`${method}: ${msg.error.message}`);
  return msg.result;
}
async function tool(base: string, name: string, args: Record<string, unknown> = {}) {
  const res = await rpc(base, 'tools/call', { name, arguments: args });
  const text: string = res.content?.[0]?.text ?? '';
  if (res.isError) throw new Error(`${name}: ${text}`);
  return text;
}

try {
  const base = await start();

  const health = await fetch(`${base}/health`);
  const healthBody: any = await health.json();
  check(
    health.ok && healthBody.status === 'ok' && /^\d+\.\d+\.\d+/.test(healthBody.version),
    '/health reports ok + version'
  );

  const preflight = await fetch(`${base}/mcp`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://example.test', 'Access-Control-Request-Method': 'POST' },
  });
  check(
    preflight.status === 204 &&
      preflight.headers.get('access-control-allow-origin') === '*' &&
      /mcp-protocol-version/i.test(preflight.headers.get('access-control-allow-headers') ?? ''),
    'CORS preflight allows browser clients'
  );

  const init = await rpc(base, 'initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'ship-mcp-smoke-http', version: '1' },
  });
  check(init.serverInfo?.name === 'ship-ui-mcp' && init.capabilities?.tools, 'initialize over HTTP');

  const tools = await rpc(base, 'tools/list');
  check(
    tools.tools.some((t: any) => t.name === 'search_components') &&
      tools.tools.every((t: any) => t.annotations?.readOnlyHint === true),
    `tools/list over HTTP (${tools.tools.length} read-only tools)`
  );

  const firstHit: Record<string, string> = { button: '[shButton]', 'date picker': 'sh-datepicker', modal: 'sh-dialog' };
  for (const [query, expected] of Object.entries(firstHit)) {
    const hits = JSON.parse(await tool(base, 'search_components', { query }));
    check(
      hits[0]?.selector === expected,
      `search "${query}" ranks ${expected} first (got ${hits[0]?.selector ?? 'nothing'})`
    );
  }

  // Stateless: concurrent requests each get their own server + transport.
  const parallel = await Promise.all(
    ['select', 'table', 'tabs', 'dialog', 'toggle'].map((s) =>
      tool(base, 'get_component_details', { selector: s, sections: ['api'] }).then((t) => JSON.parse(t).selector)
    )
  );
  check(
    parallel.join() === 'sh-select,sh-table,sh-tabs,sh-dialog,sh-toggle',
    `concurrent requests resolve independently (${parallel.join(', ')})`
  );

  const bad = await tool(base, 'validate_template', {
    html: '<sh-buton>Go</sh-buton>\n<button shButton variant="fancy">Go</button>',
    ts: '@Component({ imports: [ShipButton] })',
  });
  check(
    bad.includes('shButton is a directive') && bad.includes('"fancy" is not a valid variant'),
    'validate_template flags mistakes over HTTP'
  );
  const good = await tool(base, 'validate_template', {
    html: '<button shButton variant="raised" color="primary">Save</button>',
    ts: '@Component({ imports: [ShipButton] })',
  });
  check(
    good.startsWith('No errors'),
    `validate_template passes a correct template${good.startsWith('No errors') ? '' : `: ${good}`}`
  );

  const get = await fetch(`${base}/mcp`, { headers: { Accept: 'text/event-stream' } });
  check(get.status === 405, `GET /mcp is 405 in stateless mode (got ${get.status})`);

  const notJson = await post(base, '{nope');
  check(notJson.status === 400, `malformed JSON is 400 (got ${notJson.status})`);

  const huge = await post(base, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/list',
    params: { pad: 'x'.repeat(1_100_000) },
  }).catch(
    () => ({ status: 413 }) as Response // the server may drop the socket mid-upload
  );
  check(huge.status === 413, `oversized body is 413 (got ${huge.status})`);

  const missing = await fetch(`${base}/nope`);
  check(missing.status === 404, 'unknown path is 404');

  // A second instance with a tiny rate limit.
  const limited = await start({ MCP_RATE_LIMIT: '2' });
  const statuses: number[] = [];
  for (let i = 0; i < 3; i++)
    statuses.push((await post(limited, { jsonrpc: '2.0', id: i, method: 'tools/list' })).status);
  check(statuses.join() === '200,200,429', `rate limit kicks in (${statuses.join(', ')})`);
} catch (e) {
  failures.push(String(e));
  console.error(e);
} finally {
  for (const c of children) c.kill();
}

if (failures.length) {
  console.error(`\n${failures.length} HTTP smoke check(s) failed for ${bin}`);
  process.exit(1);
}
console.log(`\nMCP HTTP smoke test passed for ${bin}`);
