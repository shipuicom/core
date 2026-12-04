/**
 * Runs one task against the Claude Messages API in a manual tool-use loop. In "mcp" mode the
 * bundled ShipUI MCP server's tools are passed through as Anthropic tool definitions and every
 * call is forwarded to the server over stdio; in "baseline" mode there are no tools.
 *
 * Plain `fetch`, no SDK dependency: the request shape is the documented Messages API.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

export type Mode = 'mcp' | 'baseline';

const API_URL = process.env.ANTHROPIC_BASE_URL?.replace(/\/$/, '') ?? 'https://api.anthropic.com';
const API_VERSION = '2023-06-01';

interface ToolDef {
  name: string;
  description?: string;
  input_schema: Record<string, unknown>;
}

export interface McpHandle {
  tools: ToolDef[];
  call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }>;
  close(): Promise<void>;
}

export async function connectMcp(serverPath: string): Promise<McpHandle> {
  const transport = new StdioClientTransport({ command: 'node', args: [serverPath], stderr: 'ignore' });
  const client = new Client({ name: 'ship-ui-agent-evals', version: '0.0.0' });
  await client.connect(transport);
  const { tools } = await client.listTools();
  return {
    tools: tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: (t.inputSchema as Record<string, unknown>) ?? { type: 'object', properties: {} },
    })),
    async call(name, args) {
      try {
        const res = (await client.callTool({ name, arguments: args })) as {
          content?: { type: string; text?: string }[];
          isError?: boolean;
        };
        const text = (res.content ?? []).map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n');
        return { text, isError: !!res.isError };
      } catch (e) {
        return { text: `Tool error: ${(e as Error).message}`, isError: true };
      }
    },
    close: () => client.close(),
  };
}

const BASE_SYSTEM = `You are an expert Angular developer (Angular 22: standalone components, signals, built-in control flow) working in a project that uses the ShipUI component library (@ship-ui/core).
Write the component the user asks for using ShipUI components and directives wherever ShipUI has one.
When you are done, reply with exactly two fenced code blocks and nothing that needs editing:
1. \`\`\`html — the component template.
2. \`\`\`ts — the standalone component class, with every import it needs listed in \`imports: [...]\`.`;

const MCP_SYSTEM = `${BASE_SYSTEM}
You have the ShipUI MCP tools. Use them to look up the right components, their inputs, slots and imports, and check your template before you answer.`;

export interface RunResult {
  text: string;
  turns: number;
  toolCalls: Record<string, number>;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
  stopReason: string;
  error?: string;
  ms: number;
}

interface ContentBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
}

async function postMessages(body: unknown, apiKey: string): Promise<any> {
  let delay = 2000;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${API_URL}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': API_VERSION },
      body: JSON.stringify(body),
    });
    if (res.ok) return res.json();
    const text = await res.text();
    const retryable = res.status === 429 || res.status === 529 || res.status >= 500;
    if (!retryable || attempt >= 5) throw new Error(`API ${res.status}: ${text.slice(0, 500)}`);
    const after = Number(res.headers.get('retry-after'));
    await new Promise((r) => setTimeout(r, after > 0 ? after * 1000 : delay));
    delay = Math.min(delay * 2, 60_000);
  }
}

export async function runAgent(opts: {
  prompt: string;
  mode: Mode;
  model: string;
  apiKey: string;
  mcp?: McpHandle;
  maxTurns: number;
  effort?: string;
}): Promise<RunResult> {
  const started = Date.now();
  const toolCalls: Record<string, number> = {};
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const messages: { role: 'user' | 'assistant'; content: unknown }[] = [{ role: 'user', content: opts.prompt }];
  const tools = opts.mode === 'mcp' ? opts.mcp?.tools : undefined;
  let text = '';
  let stopReason = '';
  let turns = 0;

  try {
    for (let turn = 1; turn <= opts.maxTurns; turn++) {
      turns = turn;
      const body: Record<string, unknown> = {
        model: opts.model,
        max_tokens: 16000,
        system: opts.mode === 'mcp' ? MCP_SYSTEM : BASE_SYSTEM,
        messages,
        // Caches the tool list + system prompt across turns and runs.
        cache_control: { type: 'ephemeral' },
      };
      if (tools?.length) body.tools = tools;
      if (opts.effort) body.output_config = { effort: opts.effort };

      const res = await postMessages(body, opts.apiKey);
      usage.input += res.usage?.input_tokens ?? 0;
      usage.output += res.usage?.output_tokens ?? 0;
      usage.cacheRead += res.usage?.cache_read_input_tokens ?? 0;
      usage.cacheWrite += res.usage?.cache_creation_input_tokens ?? 0;
      stopReason = res.stop_reason;
      const content = res.content as ContentBlock[];
      // Sent back unchanged (thinking blocks included) on the next turn.
      messages.push({ role: 'assistant', content });
      const said = content
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('\n');
      if (said.trim()) text = said;

      if (stopReason !== 'tool_use')
        return { text, turns: turn, toolCalls, usage, stopReason, ms: Date.now() - started };

      const uses = content.filter((b) => b.type === 'tool_use');
      const results = await Promise.all(
        uses.map(async (u) => {
          toolCalls[u.name!] = (toolCalls[u.name!] ?? 0) + 1;
          const out = opts.mcp
            ? await opts.mcp.call(u.name!, u.input ?? {})
            : { text: 'No tools are available.', isError: true };
          return {
            type: 'tool_result',
            tool_use_id: u.id,
            content: out.text || '(empty)',
            is_error: out.isError || undefined,
          };
        })
      );
      messages.push({ role: 'user', content: results });
    }
    return {
      text,
      turns: opts.maxTurns,
      toolCalls,
      usage,
      stopReason: 'max_turns',
      error: `Stopped after ${opts.maxTurns} turns`,
      ms: Date.now() - started,
    };
  } catch (e) {
    return {
      text,
      turns,
      toolCalls,
      usage,
      stopReason: 'error',
      error: (e as Error).message,
      ms: Date.now() - started,
    };
  }
}
