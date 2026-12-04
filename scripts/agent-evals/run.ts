/**
 * ShipUI agent eval: how well does an AI coding agent write ShipUI code, with and without the
 * ShipUI MCP server? See README.md.
 *
 *   bun run eval:agent --dry-run
 *   bun run eval:agent --runs 3 --concurrency 4
 *   bun run eval:agent --tasks settings-form,tabs --mode mcp --model claude-sonnet-5-5
 */
import fs from 'fs';
import path from 'path';
import { parseArgs } from 'util';
import { connectMcp, runAgent, type McpHandle, type Mode } from './lib/agent';
import { dryRun } from './lib/dry-run';
import { extractAnswer, grade } from './lib/grade';
import { buildReport, toMarkdown, type RunRecord } from './lib/report';
import { loadLibrary } from './lib/library';
import { EVAL_DIR, REPO_ROOT } from './lib/paths';
import { loadTasks } from './lib/tasks';

const DEFAULT_MODEL = 'claude-sonnet-5-5';
const DEFAULT_SERVER = path.join(REPO_ROOT, 'projects/ship-ui/bin/mcp/index.js');

const { values } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    model: { type: 'string', default: DEFAULT_MODEL },
    mode: { type: 'string', default: 'both' },
    runs: { type: 'string', default: '1' },
    concurrency: { type: 'string', default: '4' },
    tasks: { type: 'string' },
    'max-turns': { type: 'string', default: '16' },
    effort: { type: 'string' },
    server: { type: 'string', default: DEFAULT_SERVER },
    out: { type: 'string' },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (values.help) {
  console.log(`Usage: bun run eval:agent [options]

  --dry-run           Check task files and grade the reference solutions; no API calls
  --model <id>        Claude model (default ${DEFAULT_MODEL})
  --mode <m>          mcp | baseline | both (default both)
  --runs <n>          Runs per task and mode (default 1)
  --concurrency <n>   Parallel runs (default 4)
  --tasks <ids>       Comma-separated task ids (default all)
  --max-turns <n>     Tool-use turns before giving up (default 16)
  --effort <level>    output_config.effort: low | medium | high | xhigh | max
  --server <path>     Bundled MCP server (default projects/ship-ui/bin/mcp/index.js)
  --out <dir>         Report folder (default scripts/agent-evals/results/<timestamp>)`);
  process.exit(0);
}

const filter = values.tasks
  ?.split(',')
  .map((s) => s.trim())
  .filter(Boolean);

if (values['dry-run']) process.exit(dryRun(filter) ? 0 : 1);

const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) {
  console.error('ANTHROPIC_API_KEY is not set. Use --dry-run to check the suite without the API.');
  process.exit(1);
}

const modes: Mode[] = values.mode === 'both' ? ['mcp', 'baseline'] : [values.mode as Mode];
if (!modes.every((m) => m === 'mcp' || m === 'baseline')) {
  console.error(`--mode must be mcp, baseline or both`);
  process.exit(1);
}
const runs = Math.max(1, Number(values.runs));
const concurrency = Math.max(1, Number(values.concurrency));
const maxTurns = Math.max(1, Number(values['max-turns']));

const lib = loadLibrary();
const tasks = loadTasks(filter);

let mcp: McpHandle | undefined;
if (modes.includes('mcp')) {
  const server = path.resolve(values.server!);
  if (!fs.existsSync(server)) {
    console.error(`MCP server not found at ${server}. Build it with \`bun run mcp:prep\`.`);
    process.exit(1);
  }
  mcp = await connectMcp(server);
  console.log(`MCP server: ${mcp.tools.length} tools (${mcp.tools.map((t) => t.name).join(', ')})`);
}

const jobs = tasks.flatMap((task) =>
  modes.flatMap((mode) => Array.from({ length: runs }, (_, i) => ({ task, mode, run: i + 1 })))
);
const startedAt = new Date().toISOString();
const records: RunRecord[] = [];
console.log(
  `Running ${jobs.length} jobs (${tasks.length} tasks × ${modes.join('+')} × ${runs}) on ${values.model}, ${concurrency} at a time`
);

let next = 0;
async function worker() {
  while (next < jobs.length) {
    const job = jobs[next++]!;
    const result = await runAgent({
      prompt: job.task.prompt,
      mode: job.mode,
      model: values.model!,
      apiKey: apiKey!,
      mcp,
      maxTurns,
      effort: values.effort,
    });
    const g = grade(job.task, extractAnswer(result.text), lib);
    records.push({ task: job.task.id, mode: job.mode, run: job.run, result, grade: g });
    const calls = Object.values(result.toolCalls).reduce((a, b) => a + b, 0);
    const why = g.pass
      ? ''
      : `  ${g.checks
          .filter((c) => !c.pass)
          .map((c) => c.name)
          .join('; ')}${result.error ? `  [${result.error.slice(0, 80)}]` : ''}`;
    console.log(
      `${g.pass ? 'pass' : 'FAIL'} ${job.task.id} ${job.mode}#${job.run} (${calls} tool calls, ${(result.ms / 1000).toFixed(0)}s)${why}`
    );
  }
}
await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));
await mcp?.close();

records.sort((a, b) => a.task.localeCompare(b.task) || a.mode.localeCompare(b.mode) || a.run - b.run);
const report = buildReport(tasks, records, { model: values.model!, startedAt, runsPerTask: runs, modes });
const outDir = path.resolve(values.out ?? path.join(EVAL_DIR, 'results', startedAt.replace(/[:.]/g, '-')));
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
const md = toMarkdown(report);
fs.writeFileSync(path.join(outDir, 'report.md'), md);
console.log(`\n${md.split('\n## Per task')[0]}`);
const shown = path.relative(process.cwd(), outDir);
console.log(`Report: ${shown.startsWith('..') ? outDir : shown}/report.{md,json}`);
