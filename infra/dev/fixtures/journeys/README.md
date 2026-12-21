# Journey scenarios

Each folder is one idea that the idea-to-code eval (`bun run eval:journey <folder>`, `apps/web/e2e/README.md`) takes
through the whole product: requirements, design, tasks, work items, cloud runs and merged pull requests, with a real
model and nobody helping.

| File | What it is |
|---|---|
| `idea.md` | The idea as a person would type it: what they want, in their words. It is all the agent is told. |
| `journey.json` | The project and the spec to make, the facts the idea states (`facts`, `F1`…), what it leaves open (`open`), the names the design must build on (`interface`), files that must not change (`unchanged`), and the limits (`maxItems`, `budgetUsd` for each cloud run). |
| `repository/` | The repository the idea is about, as it is before the journey. Its own tests pass. |
| `acceptance/` | Tests of the finished code, one or more for each fact and named by it. No agent sees them: they are copied in after the last merge. |
| `baseline.json` | The score the next runs are compared with. `--baseline` writes it. |

A file whose name ends in `.fixture` is used without that suffix, so this repository's own `bun test` never runs it.

## Adding one

1. Write the idea first, and leave two or three things open that a careful person would ask about.
2. List only facts the idea really states. The requirements are marked on them, and the judge is told nothing else.
3. Write the acceptance tests against the names the idea or the repository gives. A test of a choice the idea leaves open
   would fail good work: leave those out.
4. Check the tests before any model does: they must pass on a solution you wrote yourself and fail on `repository/` as it
   is. Do not commit the solution.
5. Run it twice before `--baseline`: a model's scores move by a few points from run to run.
