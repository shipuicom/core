/**
 * Checks the suite without calling the API: every task file is well formed, every reference
 * solution passes its grader, and every deliberately broken answer in broken/ fails.
 */
import fs from 'fs';
import path from 'path';
import { grade } from './grade';
import { BROKEN_DIR, lintTask, loadComponents, loadReference, loadTasks, TASKS_DIR } from './tasks';

export function dryRun(filter?: string[]): boolean {
  const components = loadComponents();
  const tasks = loadTasks(filter);
  let ok = true;
  const fail = (msg: string) => {
    ok = false;
    console.log(`FAIL ${msg}`);
  };

  for (const task of tasks) {
    const problems = lintTask(task, task.id, components);
    if (problems.length) {
      fail(`${task.id}: task file: ${problems.join('; ')}`);
      continue;
    }
    const ref = grade(task, loadReference(task.id), components);
    if (!ref.pass) {
      const failed = ref.checks.filter((c) => !c.pass).map((c) => c.name + (c.detail ? ` (${c.detail})` : ''));
      fail(`${task.id}: reference fails: ${failed.join('; ')}`);
      continue;
    }
    // An empty reply must fail every task, so no task passes vacuously.
    if (grade(task, { html: '', ts: '' }, components).pass) {
      fail(`${task.id}: an empty answer passes`);
      continue;
    }
    console.log(`ok   ${task.id} (${ref.checks.length} checks)`);
  }

  const known = new Set(fs.readdirSync(TASKS_DIR));
  const broken = fs.existsSync(BROKEN_DIR) ? fs.readdirSync(BROKEN_DIR).filter((f) => f.endsWith('.html')) : [];
  let brokenCount = 0;
  for (const file of broken.sort()) {
    const [taskId, label] = file.replace(/\.html$/, '').split('.');
    if (!taskId || !label || !known.has(taskId)) {
      fail(`broken/${file}: name it <task-id>.<label>.html after an existing task`);
      continue;
    }
    const task = tasks.find((t) => t.id === taskId);
    if (!task) continue; // filtered out
    const tsFile = path.join(BROKEN_DIR, file.replace(/\.html$/, '.ts'));
    const answer = {
      html: fs.readFileSync(path.join(BROKEN_DIR, file), 'utf-8'),
      ts: fs.existsSync(tsFile) ? fs.readFileSync(tsFile, 'utf-8') : loadReference(taskId).ts,
    };
    const g = grade(task, answer, components);
    brokenCount++;
    if (g.pass) fail(`broken/${file}: passes but should fail`);
    else {
      const why = g.checks.filter((c) => !c.pass).map((c) => c.name);
      console.log(`ok   broken/${file} fails: ${why.join('; ')}`);
    }
  }
  if (!filter?.length && brokenCount === 0) fail('no broken fixtures in broken/');

  console.log(ok ? `\nDry run passed: ${tasks.length} tasks, ${brokenCount} broken fixtures.` : '\nDry run failed.');
  return ok;
}
