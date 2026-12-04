import type { Grade } from './grade';
import type { Mode, RunResult } from './agent';
import type { Task } from './tasks';

export interface RunRecord {
  task: string;
  mode: Mode;
  run: number;
  result: RunResult;
  grade: Grade;
}

export interface ModeSummary {
  runs: number;
  passed: number;
  passRate: number;
  /** Mean fraction of checks passed. */
  meanScore: number;
  apiErrors: number;
  toolCalls: Record<string, number>;
  toolCallsPerRun: number;
  meanTurns: number;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  commonErrors: { message: string; count: number }[];
  failedChecks: { check: string; count: number }[];
}

export interface Report {
  model: string;
  startedAt: string;
  runsPerTask: number;
  modes: Mode[];
  summary: Partial<Record<Mode, ModeSummary>>;
  tasks: {
    id: string;
    title: string;
    byMode: Partial<Record<Mode, { passed: number; runs: number; meanScore: number }>>;
  }[];
  records: RunRecord[];
}

/** Line numbers and quoted values vary per run; strip them so the same mistake groups together. */
function normalize(message: string): string {
  return message.replace(/"[^"]*" is not a valid/, '"…" is not a valid').trim();
}

function top(counts: Map<string, number>, n = 10) {
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, n);
}

function summarize(records: RunRecord[]): ModeSummary {
  const toolCalls: Record<string, number> = {};
  const errors = new Map<string, number>();
  const failed = new Map<string, number>();
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let turns = 0;
  for (const r of records) {
    for (const [k, v] of Object.entries(r.result.toolCalls)) toolCalls[k] = (toolCalls[k] ?? 0) + v;
    for (const e of r.grade.errors) errors.set(normalize(e.message), (errors.get(normalize(e.message)) ?? 0) + 1);
    for (const c of r.grade.checks) if (!c.pass) failed.set(c.name, (failed.get(c.name) ?? 0) + 1);
    if (r.result.error)
      errors.set(
        `[run] ${r.result.error.slice(0, 120)}`,
        (errors.get(`[run] ${r.result.error.slice(0, 120)}`) ?? 0) + 1
      );
    tokens.input += r.result.usage.input;
    tokens.output += r.result.usage.output;
    tokens.cacheRead += r.result.usage.cacheRead;
    tokens.cacheWrite += r.result.usage.cacheWrite;
    turns += r.result.turns;
  }
  const passed = records.filter((r) => r.grade.pass).length;
  const totalCalls = Object.values(toolCalls).reduce((a, b) => a + b, 0);
  const n = records.length || 1;
  return {
    runs: records.length,
    passed,
    passRate: passed / n,
    meanScore: records.reduce((a, r) => a + r.grade.score, 0) / n,
    apiErrors: records.filter((r) => r.result.stopReason === 'error').length,
    toolCalls,
    toolCallsPerRun: totalCalls / n,
    meanTurns: turns / n,
    tokens,
    commonErrors: top(errors).map(([message, count]) => ({ message, count })),
    failedChecks: top(failed).map(([check, count]) => ({ check, count })),
  };
}

export function buildReport(
  tasks: Task[],
  records: RunRecord[],
  meta: { model: string; startedAt: string; runsPerTask: number; modes: Mode[] }
): Report {
  const summary: Report['summary'] = {};
  for (const m of meta.modes) summary[m] = summarize(records.filter((r) => r.mode === m));
  return {
    ...meta,
    summary,
    tasks: tasks.map((t) => {
      const byMode: Report['tasks'][number]['byMode'] = {};
      for (const m of meta.modes) {
        const rs = records.filter((r) => r.task === t.id && r.mode === m);
        byMode[m] = {
          passed: rs.filter((r) => r.grade.pass).length,
          runs: rs.length,
          meanScore: rs.reduce((a, r) => a + r.grade.score, 0) / (rs.length || 1),
        };
      }
      return { id: t.id, title: t.title, byMode };
    }),
    records,
  };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function toMarkdown(report: Report): string {
  const modes = report.modes;
  const out: string[] = [];
  out.push(`# ShipUI agent eval`, '');
  out.push(
    `- Model: \`${report.model}\``,
    `- Started: ${report.startedAt}`,
    `- Runs per task: ${report.runsPerTask}`,
    ''
  );

  out.push('## Overall', '');
  out.push(`| | ${modes.join(' | ')} |`, `|---|${modes.map(() => '---').join('|')}|`);
  const row = (label: string, f: (s: ModeSummary) => string) =>
    out.push(`| ${label} | ${modes.map((m) => f(report.summary[m]!)).join(' | ')} |`);
  row('Pass rate', (s) => `**${pct(s.passRate)}** (${s.passed}/${s.runs})`);
  row('Mean check score', (s) => pct(s.meanScore));
  row('Tool calls / run', (s) => s.toolCallsPerRun.toFixed(1));
  row('Turns / run', (s) => s.meanTurns.toFixed(1));
  row('API errors', (s) => String(s.apiErrors));
  row('Tokens in / out', (s) => `${s.tokens.input + s.tokens.cacheRead + s.tokens.cacheWrite} / ${s.tokens.output}`);
  out.push('');

  out.push('## Per task', '');
  out.push(`| Task | ${modes.join(' | ')} |`, `|---|${modes.map(() => '---').join('|')}|`);
  for (const t of report.tasks) {
    out.push(
      `| ${t.id} | ${modes
        .map((m) => {
          const b = t.byMode[m]!;
          return `${b.passed}/${b.runs} (${pct(b.meanScore)})`;
        })
        .join(' | ')} |`
    );
  }
  out.push('', 'Cells: runs passed / runs (mean fraction of checks passed).', '');

  for (const m of modes) {
    const s = report.summary[m]!;
    out.push(`## ${m}`, '');
    if (Object.keys(s.toolCalls).length) {
      out.push('Tool calls:', '');
      for (const [k, v] of Object.entries(s.toolCalls).sort((a, b) => b[1] - a[1])) out.push(`- \`${k}\`: ${v}`);
      out.push('');
    }
    if (s.commonErrors.length) {
      out.push('Most common validator errors:', '');
      for (const e of s.commonErrors) out.push(`- ${e.count}× ${e.message}`);
      out.push('');
    }
    if (s.failedChecks.length) {
      out.push('Most failed checks:', '');
      for (const c of s.failedChecks) out.push(`- ${c.count}× ${c.check}`);
      out.push('');
    }
  }
  return out.join('\n');
}
