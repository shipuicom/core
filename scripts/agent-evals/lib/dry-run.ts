/**
 * Checks the suite against the current library without calling the API:
 * - every task names only components, slots, inputs and options that exist in components.json;
 * - a reference answer (a docs example, or one built from components.json) passes the task;
 * - every mutation of that reference (lib/mutations.ts) fails, and so does an empty answer.
 */
import { grade } from './grade';
import { loadLibrary } from './library';
import { mutations } from './mutations';
import { findReference } from './references';
import { lintTask, loadTasks } from './tasks';

export function dryRun(filter?: string[]): boolean {
  const lib = loadLibrary();
  const tasks = loadTasks(filter);
  let ok = true;
  let mutationCount = 0;
  let examples = 0;
  const fail = (msg: string) => {
    ok = false;
    console.log(`FAIL ${msg}`);
  };

  for (const task of tasks) {
    const problems = lintTask(task, task.id, lib);
    if (problems.length) {
      fail(`${task.id}: task no longer matches the library:\n       ${problems.join('\n       ')}`);
      continue;
    }
    const ref = findReference(task, lib);
    const g = grade(task, ref.answer, lib);
    if (!g.pass) {
      const failed = g.checks.filter((c) => !c.pass).map((c) => c.name + (c.detail ? ` (${c.detail})` : ''));
      fail(`${task.id}: reference (${ref.source}) fails: ${failed.join('; ')}`);
      continue;
    }
    if (ref.source !== 'synthesized') examples++;
    if (grade(task, { html: '', ts: '' }, lib).pass) fail(`${task.id}: an empty answer passes`);

    const muts = mutations(task, ref.answer, lib);
    const passing = muts.filter((m) => grade(task, m.answer, lib).pass);
    for (const m of passing) fail(`${task.id}: mutation "${m.label}" still passes`);
    if (!muts.length) fail(`${task.id}: no mutation applies`);
    mutationCount += muts.length;
    if (!passing.length && muts.length) {
      console.log(
        `ok   ${task.id}  ref: ${ref.source}; ${muts.length} mutations fail (${muts.map((m) => m.label).join(', ')})`
      );
    }
  }

  console.log(
    ok
      ? `\nDry run passed: ${tasks.length} tasks (${examples} graded against docs examples), ${mutationCount} mutations rejected.`
      : '\nDry run failed.'
  );
  return ok;
}
