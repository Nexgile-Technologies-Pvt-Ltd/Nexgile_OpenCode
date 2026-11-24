# Artifacts benchmark against Claude (ART-64, #306)

The same 12 prompts (`prompts.json`, two per area: interactive tool, dashboard, landing page,
report, deck, diagram) run in Nexgile Code and in claude.ai, compared side by side.

## Run our side and build the page

```bash
bun run electron:build
DEEPSEEK_API_KEY=... bun run benchmark:artifacts -- --workers=3
```

One command runs `artifacts-benchmark.e2e.ts` with a real model and writes one run folder
(`benchmark-out/<date>`, or `BENCH_OUT`):

| Path | What |
| --- | --- |
| `nexgile/<id>/{1280,390}-{light,dark}.png` | The artifact alone, its box pinned to that width (heights in `prompts.json`) |
| `nexgile/<id>/chat.png` | The chat after the turn |
| `nexgile/<id>/content.*` | The artifact's saved content |
| `nexgile/<id>/result.json` | Type, turn time, tool calls, facts missing, render check, page errors; `verdict` is `artifact`, `no artifact` or `app crashed` |
| `claude/README.md` | What a person captures from claude.ai, with the prompts |
| `claude/<id>/` | The Claude side, same file names, plus optional `notes.txt` and `chat.png` |
| `claude/meta.json` | Date, plan and model used on claude.ai |
| `scores/*.csv` | Reviewers' scores, downloaded from the page |
| `comparison.html` | The side-by-side page with the scoring sheet |

`BENCH_ONLY=<id,id>` runs only those prompts. After the Claude screenshots or scores are added,
rebuild the page without running anything: `bun scripts/build-benchmark-comparison.ts <run folder>`.

## Scoring

Two reviewers score each side 1 to 5 on: works without errors, every given fact present,
interactivity works, looks finished, phone width OK. The page keeps scores in the browser,
downloads them as CSV, and loads a CSV back; CSVs saved in `scores/` are averaged on the
page's next build.

Do not change a prompt once a run has been scored. Add a new version of the file instead, so the
before and after runs (ART-75) compare the same prompts.
