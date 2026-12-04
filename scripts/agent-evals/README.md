# Agent evals

Measures how well an AI coding agent writes ShipUI code, with and without the ShipUI MCP server, so changes to tool
descriptions, search and component data can be judged by results.

```bash
bun mcp-server/scan.ts          # library data the grader reads
bun run eval:agent --dry-run    # checks the suite against the current library; no API calls
bun run mcp:prep                # bundled MCP server, for real runs
bun run eval:agent --help       # options for a real run (needs ANTHROPIC_API_KEY)
```

## How it stays in step with the library

Nothing here restates the library. Everything is read from the generated `assets/mcp` data:

- Each `tasks/<id>/task.json` is a prompt plus checks named in library terms: component classes, slots and inputs.
  The dry run fails when a name no longer exists in `components.json`.
- The answer every task is checked against is the first docs example from `examples.json` that passes it. When no
  example fits, the answer is built from `components.json`.
- The broken answers are made by mutating that answer with common agent mistakes, using real option, slot and
  directive names. Every one must fail. See `lib/mutations.ts`.

Grading combines `validateTemplate`, the same checker as `ship-lint` and `validate_template`, with the task's
checks. See `lib/grade.ts`. CI runs the dry run in the lint job.

## Reading a report

A real run writes `results/<timestamp>/report.md` and `report.json`:

- the pass rate and mean check score, per mode (`mcp` and `baseline`) and per task;
- the most common validator errors and failed checks;
- MCP tool-call counts.

Compare `mcp` with `baseline`, and before with after a change. Runs vary, so use `--runs 3` or more before you trust
a gap of a few points.
