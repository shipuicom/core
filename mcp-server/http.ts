/**
 * Streamable HTTP transport for the ShipUI MCP server (`ship-mcp --http`), for hosting it as a remote server.
 *
 * Stateless: every tool is read-only over public docs data, so each POST gets its own server + transport and no
 * session is kept. Endpoints: `POST /mcp` (JSON-RPC), `GET /health`. CORS is open so browser-based clients work.
 * There is no auth; abuse is bounded by a request body limit and a per-IP fixed-window rate limit.
 *
 * Environment (flags win): PORT, HOST, MCP_MAX_BODY_BYTES, MCP_RATE_LIMIT (requests per minute per IP, 0 = off),
 * MCP_TRUST_PROXY (1 = take the client IP from X-Forwarded-For), MCP_CORS_ORIGIN (default `*`).
 */
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import http, { type IncomingMessage, type ServerResponse } from 'http';

export interface CliArgs {
  http: boolean;
  port: number;
  host: string;
}

export function parseCliArgs(argv: string[]): CliArgs {
  const value = (flag: string) => {
    const i = argv.findIndex((a) => a === flag || a.startsWith(`${flag}=`));
    if (i < 0) return undefined;
    const arg = argv[i]!;
    return arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[i + 1];
  };
  const port = Number(value('--port') ?? process.env['PORT'] ?? 3333);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`ship-mcp: invalid port "${port}"`);
  return {
    http: argv.includes('--http'),
    port,
    host: value('--host') ?? process.env['HOST'] ?? '127.0.0.1',
  };
}

export interface HttpOptions {
  port: number;
  host: string;
  version: string;
  maxBodyBytes?: number;
  rateLimitPerMinute?: number;
  trustProxy?: boolean;
  corsOrigin?: string;
}

const envNumber = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return process.env[name] !== undefined && Number.isFinite(n) ? n : fallback;
};

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

function readBody(req: IncomingMessage, limit: number): Promise<string> {
  const declared = Number(req.headers['content-length']);
  if (declared > limit) return Promise.reject(new HttpError(413, `Request body exceeds ${limit} bytes`));
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, `Request body exceeds ${limit} bytes`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  if (res.headersSent) return res.end();
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

function rpcError(
  res: ServerResponse,
  status: number,
  code: number,
  message: string,
  headers?: Record<string, string>
) {
  sendJson(res, status, { jsonrpc: '2.0', error: { code, message }, id: null }, headers);
}

/** Fixed one-minute windows per client IP. */
function createRateLimiter(limit: number) {
  const windows = new Map<string, { start: number; count: number }>();
  const sweep = setInterval(() => {
    const cutoff = Date.now() - 60_000;
    for (const [ip, w] of windows) if (w.start < cutoff) windows.delete(ip);
  }, 60_000);
  sweep.unref();
  return (ip: string): { ok: boolean; retryAfter: number } => {
    if (limit <= 0) return { ok: true, retryAfter: 0 };
    const now = Date.now();
    let w = windows.get(ip);
    if (!w || now - w.start >= 60_000) windows.set(ip, (w = { start: now, count: 0 }));
    w.count++;
    return { ok: w.count <= limit, retryAfter: Math.ceil((w.start + 60_000 - now) / 1000) };
  };
}

export function startHttpServer(createServer: () => Server, options: HttpOptions): Promise<http.Server> {
  const maxBodyBytes = options.maxBodyBytes ?? envNumber('MCP_MAX_BODY_BYTES', 1_000_000);
  const trustProxy = options.trustProxy ?? process.env['MCP_TRUST_PROXY'] === '1';
  const allowLimit = createRateLimiter(options.rateLimitPerMinute ?? envNumber('MCP_RATE_LIMIT', 120));
  const cors = {
    'Access-Control-Allow-Origin': options.corsOrigin ?? process.env['MCP_CORS_ORIGIN'] ?? '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
    'Access-Control-Expose-Headers': 'Mcp-Session-Id, Mcp-Protocol-Version',
    'Access-Control-Max-Age': '86400',
  };

  const clientIp = (req: IncomingMessage) => {
    const forwarded = trustProxy
      ? String(req.headers['x-forwarded-for'] ?? '')
          .split(',')[0]
          ?.trim()
      : '';
    return forwarded || req.socket.remoteAddress || 'unknown';
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');

    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }
    if (pathname === '/health' || pathname === '/healthz') {
      sendJson(res, 200, { status: 'ok', name: 'ship-ui-mcp', version: options.version });
      return;
    }
    if (pathname !== '/mcp') {
      sendJson(res, 404, { error: 'Not found. The MCP endpoint is /mcp.' });
      return;
    }
    // Stateless: no standalone SSE stream (GET) and no sessions to end (DELETE).
    if (req.method !== 'POST') {
      rpcError(res, 405, -32000, 'Method not allowed. This server is stateless: POST JSON-RPC to /mcp.', {
        Allow: 'POST, OPTIONS',
      });
      return;
    }

    const limit = allowLimit(clientIp(req));
    if (!limit.ok) {
      rpcError(res, 429, -32000, 'Too many requests', { 'Retry-After': String(limit.retryAfter) });
      return;
    }

    let body: unknown;
    try {
      body = JSON.parse(await readBody(req, maxBodyBytes));
    } catch (e) {
      if (e instanceof HttpError) rpcError(res, e.status, -32000, e.message, { Connection: 'close' });
      else rpcError(res, 400, -32700, 'Parse error: body must be JSON');
      return;
    }

    const server = createServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  };

  const httpServer = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      console.error('ShipUI MCP: request failed', e);
      rpcError(res, 500, -32603, 'Internal server error');
    });
  });
  httpServer.requestTimeout = 30_000;
  httpServer.headersTimeout = 15_000;

  const shutdown = () => httpServer.close(() => process.exit(0));
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  return new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(options.port, options.host, () => {
      const addr = httpServer.address();
      const port = typeof addr === 'object' && addr ? addr.port : options.port;
      const host = options.host.includes(':') ? `[${options.host}]` : options.host;
      console.error(`ShipUI MCP Server listening on http://${host}:${port}/mcp`);
      resolve(httpServer);
    });
  });
}
