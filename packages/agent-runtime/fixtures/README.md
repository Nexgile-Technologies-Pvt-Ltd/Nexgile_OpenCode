# Examples of files that the Runtime reads

| Folder | What it is |
| --- | --- |
| `test-reports` | Reports about a release (EVL-3), for pages and tests that need one. `*.json` is the file `.release/test-report.json` of a release, and `*.md` is what `explainReport` says about it. The results are made up. [The page about the report](../../../docs/agents/test-report.md) |

`UPDATE_FIXTURES=1 bun test ./packages/agent-runtime/src/evals/gate/__tests__/examples.test.ts` writes them again after the format or a sentence changed.
