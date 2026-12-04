/**
 * A known-good answer per task, made at runtime so it follows the library: the first docs example
 * (examples.json, what `get_component_examples` serves) that passes the task, or else one built
 * from components.json (selector, required inputs, the task's inputs and slots).
 */
import { validateTemplate } from '../../../projects/ship-ui/bin/src/validate-template';
import { grade } from './grade';
import { componentSelectors, parseSimple, type Component, type Library } from './library';
import type { Answer, Task } from './tasks';

export interface Reference {
  answer: Answer;
  /** `example <path>` or `synthesized`. */
  source: string;
}

export function findReference(task: Task, lib: Library): Reference {
  const ids = new Set<string>();
  for (const name of task.checks.components) for (const e of lib.byName.get(name)?.examples ?? []) ids.add(e.id);
  for (const id of ids) {
    const ex = lib.examples[id];
    if (!ex?.html) continue;
    const answer = { html: ex.html, ts: ex.ts };
    if (grade(task, answer, lib).pass) return { answer, source: `example ${id}` };
  }
  return { answer: synthesize(task, lib), source: 'synthesized' };
}

function element(sel: string, content = 'x'): string {
  const s = parseSimple(sel)!;
  const tag = s.element ?? 'span';
  const attrs = s.attrs.map((a) => (a.value === undefined ? ` ${a.name}` : ` ${a.name}="${a.value}"`)).join('');
  return /^(input|img|br|hr)$/.test(tag) ? `<${tag}${attrs} />` : `<${tag}${attrs}>${content}</${tag}>`;
}

/** One element per value when a task asks for an input twice (variant="outlined" and variant="raised"). */
function hosts(c: Component, task: Task): string[] {
  const sel = componentSelectors(c)[0]!;
  const tag = sel.element ?? 'div';
  const checks = (task.checks.inputs ?? []).filter((i) => i.component === c.name);
  const copies = Math.max(1, ...checks.map((i) => checks.filter((j) => j.input === i.input).length));
  const children = (task.checks.slots ?? []).filter((s) => s.component === c.name).map((s) => element(s.slot));
  return Array.from({ length: copies }, (_, k) => {
    const attrs = new Map<string, string>();
    for (const a of sel.attrs) attrs.set(a.name, a.value === undefined ? a.name : `${a.name}="${a.value}"`);
    for (const i of c.inputs) if (i.required && !attrs.has(i.name)) attrs.set(i.name, `[${i.name}]="${i.name}"`);
    const seen = new Map<string, number>();
    for (const i of checks) {
      const n = seen.get(i.input) ?? 0;
      seen.set(i.input, n + 1);
      if (n !== Math.min(k, checks.filter((j) => j.input === i.input).length - 1)) continue;
      attrs.set(
        i.input,
        i.twoWay
          ? `[(${i.input})]="${i.input}"`
          : i.value !== undefined
            ? `${i.input}="${i.value}"`
            : `[${i.input}]="${i.input}"`
      );
    }
    const open = `<${tag}${[...attrs.values()].map((a) => ` ${a}`).join('')}>`;
    return `${open}\n  ${children.join('\n  ') || 'x'}\n</${tag}>`;
  });
}

function synthesize(task: Task, lib: Library): Answer {
  const html = task.checks.components.flatMap((name) => hosts(lib.byName.get(name)!, task)).join('\n\n') + '\n';
  const used = validateTemplate(html, lib.components).used;
  const ts = `import { Component } from '@angular/core';
${used.map((u) => `import { ${u.name} } from '${u.package ?? '@ship-ui/core'}';`).join('\n')}

@Component({
  selector: 'app-reference',
  imports: [${used.map((u) => u.name).join(', ')}],
  templateUrl: './reference.html',
})
export class Reference {}
`;
  return { html, ts };
}
