/**
 * Grades an agent's answer to a task: the same template checker as `ship-lint` and the MCP
 * `validate_template` tool, plus the task's own assertions.
 */
import {
  validateTemplate,
  type TemplateComponent,
  type TemplateIssue,
} from '../../../projects/ship-ui/bin/src/validate-template';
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

function hasMarker(html: string, marker: string): boolean {
  const name = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // `marker`, `[marker]`, `[(marker)]` or `bind-marker` as an attribute of some tag.
  const attr = new RegExp(`\\s(?:\\[\\(?|bind-)?${name}(?:\\)?\\])?(?=[\\s=/>]|$)`);
  const stripped = html.replace(/<!--[\s\S]*?-->/g, '');
  for (const tag of stripped.matchAll(/<[a-zA-Z][\w-]*(?:"[^"]*"|'[^']*'|[^'">])*>/g)) {
    if (attr.test(tag[0])) return true;
  }
  return false;
}

export function grade(task: Task, answer: Answer, components: TemplateComponent[]): Grade {
  const checks: CheckResult[] = [];
  const c = task.checks;
  const wantImports = c.imports ?? true;

  checks.push({ name: 'template present', pass: answer.html.trim().length > 0 });
  if (wantImports) checks.push({ name: 'component class present', pass: /\bimports\s*:\s*\[/.test(answer.ts) });

  const report = validateTemplate(answer.html, components, wantImports ? { ts: answer.ts } : {});
  const used = report.used.map((u) => u.name);
  checks.push({
    name: 'no validator errors',
    pass: report.errors.length === 0,
    detail: report.errors.map((e) => e.message).join(' | ') || undefined,
  });

  for (const comp of c.components) {
    checks.push({ name: `uses ${comp}`, pass: used.includes(comp) });
  }
  for (const m of c.markers ?? []) {
    checks.push({ name: `marker ${m}`, pass: hasMarker(answer.html, m) });
  }
  for (const p of c.require ?? []) {
    const src = p.in === 'ts' ? answer.ts : answer.html;
    const pass = new RegExp(p.re).test(src);
    checks.push({ name: `requires /${p.re}/`, pass, detail: pass ? undefined : p.why });
  }
  for (const p of c.forbid ?? []) {
    const src = p.in === 'ts' ? answer.ts : answer.html;
    const pass = !new RegExp(p.re).test(src);
    checks.push({ name: `forbids /${p.re}/`, pass, detail: pass ? undefined : p.why });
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
