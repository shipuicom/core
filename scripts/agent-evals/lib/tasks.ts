import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { TemplateComponent } from '../../../projects/ship-ui/bin/src/validate-template';

export const EVAL_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = path.join(EVAL_DIR, '../..');
export const TASKS_DIR = path.join(EVAL_DIR, 'tasks');
export const BROKEN_DIR = path.join(EVAL_DIR, 'broken');
export const COMPONENTS_FILE = path.join(REPO_ROOT, 'projects/ship-ui/assets/mcp/components.json');

export interface Pattern {
  /** JavaScript regex source. */
  re: string;
  /** Which file it is matched against; html by default. */
  in?: 'html' | 'ts';
  /** Shown when the check fails. */
  why: string;
}

export interface TaskChecks {
  /** ShipUI class names the template must use (from the validator's `used` list), e.g. ShipSelect. */
  components: string[];
  /** Attribute names that must sit on some element, plain or bound: prefix, sort-handle, shSort. */
  markers?: string[];
  require?: Pattern[];
  forbid?: Pattern[];
  /** Check the component's `imports: [...]` lists every ShipUI class the template uses. Default true. */
  imports?: boolean;
}

export interface Task {
  id: string;
  title: string;
  tags: string[];
  prompt: string;
  checks: TaskChecks;
}

export interface Answer {
  html: string;
  ts: string;
}

export function loadComponents(): TemplateComponent[] {
  if (!fs.existsSync(COMPONENTS_FILE)) {
    throw new Error(
      `Component data missing: ${path.relative(REPO_ROOT, COMPONENTS_FILE)}. Run \`bun mcp-server/scan.ts\` first.`
    );
  }
  return JSON.parse(fs.readFileSync(COMPONENTS_FILE, 'utf-8'));
}

export function loadTasks(filter?: string[]): Task[] {
  const ids = fs
    .readdirSync(TASKS_DIR)
    .filter((d) => fs.existsSync(path.join(TASKS_DIR, d, 'task.json')))
    .sort();
  const tasks = ids.map((id) => JSON.parse(fs.readFileSync(path.join(TASKS_DIR, id, 'task.json'), 'utf-8')) as Task);
  if (!filter?.length) return tasks;
  const unknown = filter.filter((f) => !ids.includes(f));
  if (unknown.length) throw new Error(`Unknown task(s): ${unknown.join(', ')}`);
  return tasks.filter((t) => filter.includes(t.id));
}

export function loadReference(id: string): Answer {
  const dir = path.join(TASKS_DIR, id);
  return {
    html: fs.readFileSync(path.join(dir, 'reference.html'), 'utf-8'),
    ts: fs.readFileSync(path.join(dir, 'reference.ts'), 'utf-8'),
  };
}

/** Problems with a task file itself (shape, regexes, ids). Empty when it is fine. */
export function lintTask(task: Task, dirName: string, components: TemplateComponent[]): string[] {
  const problems: string[] = [];
  if (task.id !== dirName) problems.push(`id "${task.id}" does not match its folder "${dirName}"`);
  for (const key of ['title', 'prompt'] as const) if (!task[key]?.trim()) problems.push(`missing ${key}`);
  if (!Array.isArray(task.tags)) problems.push('tags must be an array');
  const c = task.checks;
  if (!c || !Array.isArray(c.components) || !c.components.length)
    problems.push('checks.components must list at least one class');
  const names = new Set(components.map((x) => x.name));
  for (const n of c?.components ?? []) if (!names.has(n)) problems.push(`checks.components: unknown ShipUI class ${n}`);
  for (const p of [...(c?.require ?? []), ...(c?.forbid ?? [])]) {
    try {
      new RegExp(p.re);
    } catch (e) {
      problems.push(`bad regex ${p.re}: ${(e as Error).message}`);
    }
    if (!p.why) problems.push(`pattern ${p.re} has no "why"`);
    if (p.in && p.in !== 'html' && p.in !== 'ts') problems.push(`pattern ${p.re}: "in" must be html or ts`);
  }
  return problems;
}
