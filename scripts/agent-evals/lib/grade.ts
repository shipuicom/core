/**
 * Grades an answer: the same template checker as `ship-lint` and the MCP `validate_template` tool,
 * plus the task's checks, all resolved against the library data.
 */
import { validateTemplate, type TemplateIssue } from '../../../projects/ship-ui/bin/src/validate-template';
import {
  hasAttr,
  inside,
  literal,
  matchesComponent,
  matchesSelector,
  parseSimple,
  scanTags,
  type Library,
} from './library';
import type { Answer, Task } from './tasks';

export interface CheckResult {
  name: string;
  pass: boolean;
  detail?: string;
}

export interface Grade {
  pass: boolean;
  /** Fraction of checks passed, 0–1. */
  score: number;
  checks: CheckResult[];
  errors: TemplateIssue[];
  warnings: TemplateIssue[];
  used: string[];
}

/**
 * Pulls the template and the component class out of a reply: the last ```html block and the last
 * ```ts block. Falls back to an inline `template:` in the TypeScript when there is no html block.
 */
export function extractAnswer(text: string): Answer {
  const blocks = [...text.matchAll(/```([\w-]*)[^\n]*\n([\s\S]*?)```/g)].map((m) => ({
    lang: m[1]!.toLowerCase(),
    body: m[2]!,
  }));
  const last = (langs: string[]) => blocks.filter((b) => langs.includes(b.lang)).pop()?.body ?? '';
  const ts = last(['ts', 'typescript']);
  let html = last(['html', 'angular', 'angular-html']);
  if (!html && ts) html = ts.match(/\btemplate\s*:\s*`([\s\S]*?)`/)?.[1] ?? '';
  return { html, ts };
}

export function grade(task: Task, answer: Answer, lib: Library): Grade {
  const checks: CheckResult[] = [];
  const c = task.checks;
  const wantImports = c.imports ?? true;
  const tags = scanTags(answer.html);

  checks.push({ name: 'template present', pass: answer.html.trim().length > 0 });
  if (wantImports) checks.push({ name: 'component class present', pass: /\bimports\s*:\s*\[/.test(answer.ts) });

  const report = validateTemplate(answer.html, lib.components, wantImports ? { ts: answer.ts } : {});
  const used = report.used.map((u) => u.name);
  checks.push({
    name: 'no validator errors',
    pass: report.errors.length === 0,
    detail: report.errors.map((e) => e.message).join(' | ') || undefined,
  });

  for (const name of c.components) checks.push({ name: `uses ${name}`, pass: used.includes(name) });

  for (const s of c.slots ?? []) {
    const comp = lib.byName.get(s.component)!;
    const sel = parseSimple(s.slot)!;
    const pass = tags
      .filter((t) => matchesComponent(t, comp))
      .some((host) => inside(tags, host).some((child) => matchesSelector(child, sel)));
    checks.push({ name: `${s.component} slot ${s.slot}`, pass });
  }

  for (const i of c.inputs ?? []) {
    const comp = lib.byName.get(i.component)!;
    const pass = tags
      .filter((t) => matchesComponent(t, comp))
      .some((t) => {
        const a = hasAttr(t, i.input);
        if (!a) return false;
        if (i.twoWay && a.kind !== 'twoWay') return false;
        return i.value === undefined || literal(a) === i.value;
      });
    const how = i.twoWay ? `[(${i.input})]` : i.value !== undefined ? `${i.input}="${i.value}"` : i.input;
    checks.push({ name: `${i.component} ${how}`, pass });
  }

  const passed = checks.filter((x) => x.pass).length;
  return {
    pass: passed === checks.length,
    score: checks.length ? passed / checks.length : 0,
    checks,
    errors: report.errors,
    warnings: report.warnings,
    used,
  };
}
