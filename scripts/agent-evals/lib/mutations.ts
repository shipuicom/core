/**
 * Deliberately broken answers, made at runtime by mutating a valid reference with the mistakes
 * agents make. Every value comes from components.json, so the mutations follow the current API.
 */
import { validateTemplate } from '../../../projects/ship-ui/bin/src/validate-template';
import {
  directiveAttr,
  hasAttr,
  inside,
  matchesComponent,
  parseSimple,
  scanTags,
  type Library,
  type Tag,
} from './library';
import type { Answer, Task } from './tasks';

export interface Mutation {
  label: string;
  answer: Answer;
}

const insertAttr = (html: string, tag: Tag, attr: string) => {
  const at = tag.start + 1 + tag.name.length;
  return html.slice(0, at) + ` ${attr}` + html.slice(at);
};

/** A near miss for a real option: `outlined` → `outline`, never another real option. */
function corrupt(value: string, options: string[]): string {
  for (const v of [value.slice(0, -1), `${value}s`, `${value}x`]) if (v && !options.includes(v)) return v;
  return `${value}-x`;
}

/** `shTooltip` → `shTooltpi`: last two letters swapped, or a doubled one when that is real too. */
function misspell(name: string, real: Set<string>): string {
  const swapped = name.slice(0, -2) + name.at(-1) + name.at(-2);
  return swapped !== name && !real.has(swapped) ? swapped : `${name}${name.at(-1)}`;
}

function shNames(lib: Library): Set<string> {
  const out = new Set<string>();
  for (const c of lib.components) {
    const d = directiveAttr(c);
    if (d && /^sh[A-Z]/.test(d)) out.add(d);
    for (const i of c.inputs) if (/^sh[A-Z]/.test(i.name)) out.add(i.name);
  }
  return out;
}

export function mutations(task: Task, ref: Answer, lib: Library): Mutation[] {
  const out: Mutation[] = [];
  const { html, ts } = ref;
  const tags = scanTags(html);
  const usable = lib.components.filter((c) => c.kind !== 'service');
  const matched = (t: Tag) => usable.filter((c) => matchesComponent(t, c));
  const real = shNames(lib);

  // 1. An option value that is not one of the input's options: an existing one corrupted, else one added.
  const optionInputs = (t: Tag) =>
    matched(t).flatMap((c) =>
      c.inputs.filter((i) => i.options?.some(Boolean)).map((input) => ({ c, input, options: input.options! }))
    );
  let badOption: Mutation | undefined;
  for (const t of tags) {
    for (const { c, input, options } of optionInputs(t)) {
      const a = t.attrs.find(
        (x) => x.kind === 'plain' && x.name === input.name && x.value && options.includes(x.value)
      );
      if (!a) continue;
      const bad = corrupt(a.value!, options);
      const open = html.slice(t.start, t.end).replace(`${a.raw}="${a.value}"`, `${a.raw}="${bad}"`);
      badOption = {
        label: `bad option ${c.name}.${input.name}="${bad}"`,
        answer: { html: html.slice(0, t.start) + open + html.slice(t.end), ts },
      };
      break;
    }
    if (badOption) break;
  }
  for (const t of badOption ? [] : tags) {
    const hit = optionInputs(t).find(({ input }) => !hasAttr(t, input.name));
    if (!hit) continue;
    const bad = corrupt(hit.options.find(Boolean)!, hit.options);
    badOption = {
      label: `bad option ${hit.c.name}.${hit.input.name}="${bad}"`,
      answer: { html: insertAttr(html, t, `${hit.input.name}="${bad}"`), ts },
    };
    break;
  }
  if (badOption) out.push(badOption);

  // 2. Each required slot left empty: the marker attribute dropped, or the element child removed.
  for (const s of task.checks.slots ?? []) {
    const comp = lib.byName.get(s.component)!;
    const sel = parseSimple(s.slot)!;
    let mutated = html;
    const hosts = tags.filter((t) => matchesComponent(t, comp));
    const children = hosts.flatMap((h) => inside(tags, h)).filter((t, i, all) => all.indexOf(t) === i);
    for (const child of children.sort((a, b) => b.start - a.start)) {
      if (sel.element && sel.element !== child.name) continue;
      if (!sel.attrs.every((a) => hasAttr(child, a.name))) continue;
      if (!sel.element) {
        // Strip the marker attributes from the opening tag.
        let open = mutated.slice(child.start, child.end);
        for (const a of child.attrs.filter((x) =>
          sel.attrs.some((s2) => s2.name.toLowerCase() === x.name.toLowerCase())
        )) {
          open = open.replace(
            new RegExp(`\\s${a.raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s*=\\s*("[^"]*"|'[^']*'|[^\\s>]+))?`),
            ''
          );
        }
        mutated = mutated.slice(0, child.start) + open + mutated.slice(child.end);
      } else {
        const end = child.close > child.end ? mutated.indexOf('>', child.close) + 1 : child.end;
        mutated = mutated.slice(0, child.start) + mutated.slice(end);
      }
    }
    if (mutated !== html) out.push({ label: `empty slot ${s.component} ${s.slot}`, answer: { html: mutated, ts } });
  }

  // 3. A directive written as an element: <button shButton> → <sh-button>.
  for (const t of tags) {
    const dir = matched(t)
      .map(directiveAttr)
      .find((d) => d && /^sh[A-Z]/.test(d));
    if (!dir) continue;
    const el = `sh-${dir
      .slice(2)
      .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
      .toLowerCase()}`;
    const attr = t.attrs.find((a) => a.name === dir)!;
    const open = html
      .slice(t.start, t.end)
      .replace(`<${t.name}`, `<${el}`)
      .replace(new RegExp(`\\s${attr.raw.replace(/[[\]()]/g, '\\$&')}(\\s*=\\s*("[^"]*"|'[^']*'))?`), '');
    out.push({
      label: `directive as element <${el}>`,
      answer: { html: html.slice(0, t.start) + open + html.slice(t.end), ts },
    });
    break;
  }

  // 4. A misspelled directive: an existing one renamed, or a real one misspelled on the first element.
  const dirTag = tags.find((t) => t.attrs.some((a) => real.has(a.name)));
  if (dirTag) {
    const a = dirTag.attrs.find((x) => real.has(x.name))!;
    const wrong = misspell(a.name, real);
    const open = html.slice(dirTag.start, dirTag.end).replace(a.raw, a.raw.replace(a.name, wrong));
    out.push({
      label: `misspelled directive ${wrong}`,
      answer: { html: html.slice(0, dirTag.start) + open + html.slice(dirTag.end), ts },
    });
  } else if (tags[0]) {
    const name = [...real].sort()[0]!;
    out.push({
      label: `misspelled directive ${misspell(name, real)}`,
      answer: { html: insertAttr(html, tags[0], misspell(name, real)), ts },
    });
  }

  // 5. A used ShipUI class missing from imports.
  if (task.checks.imports ?? true) {
    const used = validateTemplate(html, lib.components).used.map((u) => u.name);
    const m = ts.match(/\bimports\s*:\s*\[([\s\S]*?)\]/);
    const drop = used.find((n) =>
      m?.[1]!
        .split(',')
        .map((s) => s.trim())
        .includes(n)
    );
    if (m && drop) {
      const list = m[1]!
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s && s !== drop);
      out.push({
        label: `missing import ${drop}`,
        answer: { html, ts: ts.replace(m[0], `imports: [${list.join(', ')}]`) },
      });
    }
  }

  // 6. Two-way binding on an input that is not a model input.
  outer: for (const t of tags) {
    for (const c of matched(t)) {
      const input = c.inputs.find(
        (i) =>
          !i.twoWay &&
          !c.outputs.some((o) => o.name === `${i.name}Change`) &&
          !hasAttr(t, i.name) &&
          /^[a-z]\w*$/.test(i.name)
      );
      if (!input) continue;
      out.push({
        label: `two-way on ${c.name}.${input.name}`,
        answer: { html: insertAttr(html, t, `[(${input.name})]="x"`), ts },
      });
      break outer;
    }
  }

  return out;
}
