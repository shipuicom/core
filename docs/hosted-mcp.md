# Hosted MCP server

`ship-mcp` runs over stdio by default (`npx -y -p @ship-ui/core ship-mcp`). With `--http` it serves the same tools,
resources and prompts over [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#streamable-http),
so clients can add it by URL without npx.

`https://<your-host>` below is a placeholder: no public instance exists yet.

## Run it

```bash
npx -y -p @ship-ui/core ship-mcp --http --port 3333            # binds 127.0.0.1
npx -y -p @ship-ui/core ship-mcp --http --host 0.0.0.0          # all interfaces
bun run mcp:start:http                                          # from this repo, without bundling
```

Container (builds the data + bundle, runs HTTP mode on port 3333):

```bash
docker build -f Dockerfile.mcp -t ship-ui-mcp .
docker run --rm -p 3333:3333 ship-ui-mcp
curl http://localhost:3333/health
```

| Endpoint      |                                                             |
| ------------- | ----------------------------------------------------------- |
| `POST /mcp`   | MCP JSON-RPC (stateless, JSON responses)                    |
| `GET /health` | `{ "status": "ok", "name": "ship-ui-mcp", "version": "…" }` |
| `OPTIONS *`   | CORS preflight (browser-based clients)                      |

Stateless: every tool is read-only over public docs data, so each request gets its own server and no session is kept.
`GET`/`DELETE /mcp` answer 405. There is no auth.

| Setting                                               | Flag / env           | Default                                  |
| ----------------------------------------------------- | -------------------- | ---------------------------------------- |
| Port                                                  | `--port`, `PORT`     | `3333`                                   |
| Host                                                  | `--host`, `HOST`     | `127.0.0.1` (`0.0.0.0` in the container) |
| Rate limit, requests/min per IP (`0` = off)           | `MCP_RATE_LIMIT`     | `120`                                    |
| Max request body                                      | `MCP_MAX_BODY_BYTES` | `1000000`                                |
| Client IP from `X-Forwarded-For` (set behind a proxy) | `MCP_TRUST_PROXY=1`  | off                                      |
| CORS `Access-Control-Allow-Origin`                    | `MCP_CORS_ORIGIN`    | `*`                                      |

The rate limit is in memory, per instance. Put TLS in front (a reverse proxy or the host's load balancer).

## Connect a client

- **Claude Code**:
  ```bash
  claude mcp add --transport http ship-ui https://<your-host>/mcp
  ```
- **Cursor** (`.cursor/mcp.json` or `~/.cursor/mcp.json`):
  ```json
  { "mcpServers": { "ship-ui": { "url": "https://<your-host>/mcp" } } }
  ```
- **VS Code** (`.vscode/mcp.json`):
  ```json
  { "servers": { "ship-ui": { "type": "http", "url": "https://<your-host>/mcp" } } }
  ```
- **Claude Desktop / claude.ai**: **Settings** > **Connectors** > **Add custom connector**, URL `https://<your-host>/mcp`.

## Tests

`bun run mcp:smoke:http` starts the bundled server with `--http --port 0` and checks health, CORS, `tools/list`,
`search_components`, `validate_template`, concurrent requests, and the method, body and rate limits. CI runs it next to
the stdio smoke test.
