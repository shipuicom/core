# Agent evals

Measures how well an AI coding agent writes ShipUI code, with and without the ShipUI MCP server, so changes to
tool descriptions, search and component data can be judged by results.

Each task asks Claude for a component ("a settings form with a select, a toggle and a save button"). The reply is
graded automatically by the same checker as `ship-lint` and the MCP `validate_template` tool, plus the task's own
assertions.

## Run it

```bash
bun mcp-server/scan.ts          # component data the grader reads
bun run eval:agent --dry-run    # task files + grader vs. reference solutions; no API calls
```

A real run needs `ANTHROPIC_API_KEY` and the bundled MCP server:

```bash
bun run mcp:prep                # builds projects/ship-ui/bin/mcp/index.js
bun run eval:agent              # every task, with MCP and baseline, 1 run each
bun run eval:agent --tasks settings-form,tabs --runs 3 --mode mcp --concurrency 8
```

| Flag            | Default                             |                                                            |
| --------------- | ----------------------------------- | ---------------------------------------------------------- |
| `--model`       | `claude-sonnet-5-5`                 | Any Claude model id                                        |
| `--mode`        | `both`                              | `mcp` (MCP tools exposed), `baseline` (no tools) or `both` |
| `--runs`        | `1`                                 | Runs per task and mode                                     |
| `--concurrency` | `4`                                 | Parallel runs                                              |
| `--tasks`       | all                                 | Comma-separated task ids                                   |
| `--max-turns`   | `16`                                | Tool-use turns before a run gives up                       |
| `--effort`      | model default                       | `output_config.effort`                                     |
| `--server`      | `projects/ship-ui/bin/mcp/index.js` | MCP server to test                                         |
| `--out`         | `results/<timestamp>`               | Report folder (gitignored)                                 |

The runner starts the MCP server over stdio, passes its tools to the Messages API as tool definitions and forwards
each call in a manual tool-use loop. Baseline runs get the same system prompt without tools. API calls cost money:
a full run is 22 tasks × 2 modes × `--runs`.

## Reading the report

`report.md` (and the full `report.json`, every reply and check included):

- **Pass rate** — runs where every check passed. The headline number; compare `mcp` against `baseline`, and runs
  before and after a change to the MCP server.
- **Mean check score** — average fraction of checks passed; moves before the pass rate does.
- **Per task** — `passed/runs (mean score)` per mode; find the tasks the agent still gets wrong.
- **Most common validator errors** — what the agent writes wrong, e.g. `Unknown ShipUI element <sh-button>`.
- **Most failed checks** — which assertions fail: a missing slot marker, a missing import.
- **Tool calls** — how often each MCP tool is used; a tool nobody calls has a description problem.

Results vary between runs; use `--runs 3` or more before trusting a difference of a few points.

## Tasks

`tasks/<id>/` holds:

- `task.json` — the prompt and checks;
- `reference.html` and `reference.ts` — a hand-written solution that must pass.

```jsonc
{
  "id": "form-field-prefix-icon",
  "title": "Form field with a prefix icon",
  "tags": ["slots", "imports"],
  "prompt": "Build an email input with the label \"Email\" and an envelope icon in front of the text.",
  "checks": {
    "components": ["ShipFormField", "ShipIcon"], // classes the template must use
    "markers": ["prefix"], // attributes some element must carry
    "require": [{ "re": "<sh-icon[^>]*\\sprefix\\b", "why": "…" }],
    "forbid": [{ "re": "<sh-button\\b", "why": "…" }], // `"in": "ts"` matches the class instead
    "imports": true, // ShipUI classes listed in `imports: [...]`
  },
}
```

Every task also checks that a template and a component class came back and that the validator reports no errors.

`broken/<task-id>.<label>.html` (plus an optional `.ts`; the reference `.ts` otherwise) are deliberately wrong
answers. The dry run fails if one of them passes, or if an empty answer passes any task. Add a task and its
reference, run `bun run eval:agent --dry-run`, and CI runs the same check in the lint job.
