# Studio: test scenarios

Scenarios for Nexgile Studio, its Runtime, the Console and the kit, from the plain ways of working to the corners: wrong roles, foreign
organisations, broken files, two people at once, real models.

- **[studio-test-scenarios.xlsx](studio-test-scenarios.xlsx)** has every scenario with its steps, what was expected, and what was seen.
- `results.json` is what the sheet is made of. `suites.json` holds the repository's own test suites that ran in the same round, `defects.json`
  what was found, `features.json` which scenarios stand behind each feature (the sheet "Features").
- The scenarios are code: [`infra/studio-scenarios/scenarios`](../../../infra/studio-scenarios/scenarios). The words of a row and its check stand
  in one place, so the sheet says nothing that was not done.

## Run them

They need Docker, and they work on databases of this machine alone, never on staging's.

```sh
NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --detach   # Studio with platform-api
# the Runtime, the Console and the made-up business systems, with the new parts of an area and with sealed boxes
bun run agents:dev --detach --boxes --features=a2a,budgets,channels,chat,connections,files,knowledge,mcp,quality,runs,schedules,settings
bun infra/studio-scenarios/prepare.ts                     # turns Studio with its new parts on for acme-dev, and connects a Runtime

bun infra/studio-scenarios/run.ts                         # all of them
bun infra/studio-scenarios/run.ts PRJ FIL-1               # those whose id begins so
python3 infra/studio-scenarios/sheet.py                   # the Excel sheet
```

The pages (`PAG`) are looked at as they are built for production, with its headers. The development server has other files and all texts at once, so it
hides mistakes and says nothing about speed:

```sh
cd apps/web && bun run build && bunx vite preview --port 5191 --strictPort &
NEXGILE_SCENARIOS_BUILT_WEB=5191 bun infra/studio-scenarios/run.ts PAG
```

Scenarios with a real model need `DEEPSEEK_API_KEY`. Without it they count as "not run", and so does everything else that misses what it needs:
the row says what.

Two Runtimes answer. Most scenarios play in the one that `prepare.ts` starts. Those of the [new parts of an area](../../agents/runtime.md#new-parts-of-an-area)
(`TLK`, `KNB`, `SYS`, `WAT`, `PRG-001`, `BOX`) play in the area Finance of `agents:dev`, beside the made-up systems, servers and boxes that they need
([`parts.ts`](../../../infra/studio-scenarios/parts.ts)). Without a part in `--features`, its scenarios are "not run", and the row has the command.

The scenarios about faults (`OPS`) start programs, databases and connections of their own, which they stop, cut and fill up: the Runtime in
`own-runtime.ts`, platform-api in `own-studio.ts`, and a line that can be silent or cut in `line.ts`. So they need the stack above, but do not disturb
the other scenarios. `OPS-009` waits for the numbers that a Runtime sends every five minutes. Do not save a file of platform-api while scenarios run: the
development server restarts it, and they see a service that is away.

## What they do not say

- A real model answers differently from time to time. A scenario with one says how often it asked and how often the answer had to be right.
- One known weakness of the small model: German words for a time such as "übernächste Woche" were read right in 11 of 60 tries. Let a form or a rule
  set a date that matters, not a model.
- Nothing here ran against a real SAP, ServiceNow or SharePoint, on Windows or on macOS.

## Add one

Add an object to a file in `scenarios/`: an id that stays for ever, the words of the row, and `run`, which answers with what it saw and throws
when that is not what was expected. When a scenario finds a defect, put the number of the issue into `issue`. A new kind of scenario belongs into
`features.json` too.
