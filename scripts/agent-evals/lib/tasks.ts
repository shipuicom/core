/**
 * Task files: a prompt plus checks stated in library terms (component class, slot, input, option).
 * `lintTask` checks every name against components.json, so a rename or removal in the library
 * fails the dry run instead of leaving a stale task behind.
 */
import fs from 'fs';
import path from 'path';
import { slotAlternatives, type Library } from './library';
import { TASKS_DIR } from './paths';

export interface SlotCheck {
  /** Component class, e.g. ShipFormField. */
  component: string;
  /** One alternative from the component's slots or markers: `[prefix]`, `input`, `[sort-handle]`. */
  slot: string;
}

export interface InputCheck {
  component: string;
  input: string;
  /** Must be bound two-way: `[(input)]`. Only valid for model inputs. */
  twoWay?: boolean;
  /** Must be set to this literal, one of the input's options. */
  value?: string;
}

export interface TaskChecks {
  /** Component classes the template must use. */
  components: string[];
  /** Children each component must have in the named slot. */
  slots?: SlotCheck[];
  /** Inputs that must be set on the component's element. */
  inputs?: InputCheck[];
  /** The component class's `imports: [...]` lists every ShipUI class the template uses. Default true. */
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

export function loadTasks(filter?: string[]): Task[] {
  const ids = fs
    .readdirSync(TASKS_DIR)
    .filter((d) => fs.existsSync(path.join(TASKS_DIR, d, 'task.json')))
    .sort();
  const unknown = (filter ?? []).filter((f) => !ids.includes(f));
  if (unknown.length) throw new Error(`Unknown task(s): ${unknown.join(', ')}`);
  return ids
    .filter((id) => !filter?.length || filter.includes(id))
    .map((id) => JSON.parse(fs.readFileSync(path.join(TASKS_DIR, id, 'task.json'), 'utf-8')) as Task);
}

/** Problems with a task file: its shape, and every component, slot, input and option it names. */
export function lintTask(task: Task, dirName: string, lib: Library): string[] {
  const problems: string[] = [];
  if (task.id !== dirName) problems.push(`id "${task.id}" does not match its folder "${dirName}"`);
  for (const key of ['title', 'prompt'] as const) if (!task[key]?.trim()) problems.push(`missing ${key}`);
  if (!Array.isArray(task.tags)) problems.push('tags must be an array');
  const c = task.checks;
  if (!c || !Array.isArray(c.components) || !c.components.length) {
    return [...problems, 'checks.components must list at least one component class'];
  }

  const component = (name: string, where: string) => {
    const found = lib.byName.get(name);
    if (!found) problems.push(`${where}: no component ${name} in components.json`);
    else if (found.kind === 'service') problems.push(`${where}: ${name} is a service, not usable in a template`);
    return found?.kind === 'service' ? undefined : found;
  };

  for (const name of c.components) component(name, 'components');
  for (const s of c.slots ?? []) {
    const comp = component(s.component, `slots ${s.slot}`);
    if (!comp) continue;
    if (!c.components.includes(s.component)) problems.push(`slots: ${s.component} is not in checks.components`);
    const alts = slotAlternatives(comp);
    if (!alts.includes(s.slot)) {
      problems.push(`slots: ${s.component} has no slot "${s.slot}" (has ${alts.join(', ') || 'none'})`);
    }
  }
  for (const i of c.inputs ?? []) {
    const comp = component(i.component, `inputs ${i.input}`);
    if (!comp) continue;
    if (!c.components.includes(i.component)) problems.push(`inputs: ${i.component} is not in checks.components`);
    const input = comp.inputs.find((x) => x.name === i.input);
    if (!input) {
      problems.push(`inputs: ${i.component} has no input "${i.input}"`);
      continue;
    }
    if (i.twoWay && !input.twoWay && !comp.outputs.some((o) => o.name === `${i.input}Change`)) {
      problems.push(`inputs: ${i.component}.${i.input} is not a model input, so it cannot be two-way`);
    }
    if (i.value !== undefined && !input.options?.includes(i.value)) {
      problems.push(
        `inputs: "${i.value}" is not an option of ${i.component}.${i.input} (${input.options?.join(', ') || 'no options'})`
      );
    }
  }
  return problems;
}
