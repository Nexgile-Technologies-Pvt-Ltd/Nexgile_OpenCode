# Load, scale and cost tests (OPS-08)

Repeatable load scenarios for Nexgile Cloud: how many people and runners one environment carries within OPS-04's
SLOs, what breaks first, and what a workspace costs. Findings go to
[docs/cloud/capacity-and-cost.md](../../docs/cloud/capacity-and-cost.md#load-tests).

| Milestone | What | State |
|---|---|---|
| M1 | this tooling on the local stack: the driver, `check.ts`, `budgets.json`, `run.ts`, the fake model, L1 to L3 at `--env local --scale 0.05` | done |
| M2 | staging runs at beta scale (L1 to L5, L8, L9): load people, load generators, the staging fake model, the metrics store | needs Aryan (below) |
| M3 | the cost model, the weekly regression, the GA scenario | needs Aryan (billing export) |

## Running a scenario locally

L1 needs only the stack; L2 and L3 need container runners:

```bash
bun run runner:image
```

```bash
NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --detach
```

```bash
bun run load:run --scenario L3 --env local --scale 0.05
```

`--scale` is the share of the beta load (0.05 locally by default, 1 for staging, 5 for GA) and `--duration` the run's
length (`90s`, `5m`, `1h`; locally 2 minutes for L1 and L2 and 5 for L3 by default, staging the scenario's full
duration). Behind a TLS-inspecting proxy, build the runner image with `RUNNER_BUILD_CA_FILE=<the proxy's CA bundle>`.

Each run writes `infra/load/results/local/<time>-<scenario>.log` and `.json` (git-ignored), then checks the result
with `check.ts` and exits with its code: 0 every threshold met, 1 one missed or not measured.

```bash
bun run load:check infra/load/results/local/<file>.json
```

`--env production`, or any target under the production domain (`NEXGILE_PRODUCTION_DOMAIN`, frames included) and not
under the staging one, is refused before anything is sent.

### What a local run uses

- **People**: `load-0001@load.test` … (the reserved `.test` domain), added as editors of Acme Dev and Globex Dev the
  way the seeds add people (`infra/dev/seed/orgs-and-members.ts`), signed in through the development sign-in.
- **Runners**: workspaces `load-1` … in Acme Dev and Globex Dev (each runs at most `PLATFORM_DEFAULT_MAX_RUNNING`, 3,
  so scale 0.05's five fit), created by the organisation's owner, shared with the people that connect to them, and
  stopped after the run (`NEXGILE_LOAD_KEEP_RUNNERS=1` keeps them running for the next one).
- **The model**: the load fake model on a free loopback port, which the runners reach through the stack's fake model
  front as a `scripted-<8 hex>` model; each load workspace's default connection points at it.
- **The checkout**: L3's sessions work in the workspace's repository checkout, which the owner trusts first
  (`cloud-workspace:trust-repository` at the HEAD its summary shows, RUN-05), as in the web app; in an untrusted folder
  every command would wait for a person.

**Runner containers.** Since 6d90486b (RUN-16, #474) platform-api starts each runner with RUN-09's security profile,
so local runners become ready and L2 and L3 run on `main`. Commands inside a runner's sandbox still fail until the
Docker provider keeps the bootstrap folder for the container's life (reported on #474: `onRunning` deletes it, and
bubblewrap cannot hide a mount point whose folder is gone): L3's scripted `bash` steps then show as tool errors
(`runners.tool_errors`), the turns still complete.

**Room for the runners.** Each organisation runs at most `PLATFORM_DEFAULT_MAX_RUNNING` (3) workspaces. A run counts
what each one already runs besides its `load-<n>` workspaces, stops load workspaces it does not need, and stops with
"N runners do not fit" when the others leave too little room (OPS-12's `isolation-*` workspaces, for one).

**Between runs.** platform-api runs with `bun --watch` locally, so changing one of its files restarts it and drops
every gateway connection (L2 then reports them as unexpected disconnects). A dead instance's connections still count
toward PLT-08's limits for 90 s, so a run started within that time is refused 429 `too_many_connections`: wait
90 s, or clear the registry as [runner-gateway.md](../../docs/cloud/runner-gateway.md) says.

## The scenarios

| ID | Load (beta scale) | Local (0.05) | Passes when |
|---|---|---|---|
| L1 API | 200 requests/s: 70% lists, 20% details, 10% writes | 10 requests/s from 5 people | p95 ≤ 300 ms, p99 ≤ 1 s, errors other than 429 < 0.1%, 429 < 1%, API CPU < 70% (staging) |
| L2 Gateway | 2,000 WebSockets to 100 runners from 200 people, 1 RPC/s each | 100 to 5 runners from 10 people | round trip p95 ≤ 50 ms, no unexpected disconnect, RPC errors < 0.1%, added latency p95 ≤ 50 ms (staging) |
| L3 Runners | 100 runners, a scripted turn every 30 s | 5 runners | task start p95 ≤ 5 s, no runner killed for memory, no lost turn |
| L4 to L9, GA | wake storm, soak, co-editing, MCP, failure, events and files, GA | M2 and M3 | see `budgets.json` |

The thresholds are in [budgets.json](budgets.json) (OPS-04's beta targets, [slo.md](../../docs/cloud/slo.md)). A
`driver` threshold is measured by the driver; a `server` one comes from OPS-04's metrics store in staging, and a local
result shows it as "not checked locally".

- **L1** paces requests open-loop (`driver/pace.ts`): they start on schedule whether or not earlier ones answered, so a
  slow server shows as latency, not as fewer requests, and starts that could not run are counted
  (`api.skipped_starts`). The write is the person's notification preferences written back: the whole write path, and
  nothing left behind.
- **L2** opens each connection as a browser tab does (`driver/gateway.ts`: the upgrade with the session cookie and the
  web origin, the handshake, requests by id), ramps them up, then calls `server:getStatus` once a second on each. The
  round trip includes the gateway's added latency, so a round trip within 50 ms bounds it from above. The ramp (one
  connection every 50 ms) passes PLT-08's upgrade limits (30 a minute per person, 60 per address) locally only
  because development multiplies them (`PLATFORM_RATE_LIMIT_FACTOR`); in staging, M2 spreads the 2,000 connections
  over the generators' addresses and ramps within those limits.
- **L3** gives each runner one session and sends a turn every 30 s from its own phase; the fake model's `fake-load`
  script reads a file, runs `git status`, writes a file and runs a short command, 2 to 10 s a turn. Task start is from
  sending the message to the session's first event; a turn whose reply is not in the thread at the end is lost.

## The fake model

`fake-llm/` is the model the load runners use, the same on every run and free:

- `model.ts`: OpenAI-compatible (`/v1/models`, `/v1/chat/completions`, streamed or not). Scripts are OPS-01's
  `--scripted` files in `fake-llm/scripts/<name>.json`, chosen by the model id `fake-<name>` (any other id gets
  `fake-load`). The position in a script comes from the conversation (the user messages so far and the assistant
  messages since the last one), so hundreds of runners share one server; the end-to-end tests' scripted server keeps
  one position for its one agent.
- `server.ts`: the entry, refusing only `NEXGILE_ENV=production`; `Dockerfile` builds the staging image (one bundled
  file and the scripts, OPS-03's image rules). OPS-12 adds its `prompt-injection` and `cross-tenant` scripts here;
  SPC-18's `phase4.json` (`fake-phase4`) is the cloud thread of the Phase 4 journey on staging
  ([phase-4-acceptance.md](../../docs/specs/phase-4-acceptance.md)): it commits a file, pushes, opens the pull request
  `NEX-1: Count failed sign-ins` and reports the run finished.

```bash
bun infra/load/fake-llm/server.ts --port 8080 --turn-seconds 2-10
```

## Result files

A result names the release it ran against (`release.sha`) and the run that produced it (`run.link`: the workflow run,
or the run's log as a `file://` URL); `check.ts` refuses a file without either, and recomputes every threshold from
the file's metrics, so a number cannot be typed in by hand. Staging summaries are committed in `results/` as
`<yyyy-mm-dd>-<scenario>.json` (M2).

## Writing a scenario

A scenario (`scenarios/<ID>-<name>.ts`) exports a `Scenario`: its plan at a scale and a `run` that answers the planned
load, the limits in force and the measured metrics, named as in `budgets.json`. Register it in `run.ts`'s
`SCENARIO_RUNNERS`, add its thresholds to `budgets.json`, and test its plan in `__tests__/driver.test.ts`.

## What M2 and M3 need

- The load people `load-0001` … `load-0200` (to `load-1000` for GA) on the account server's staging client, with their
  password in the staging secret manager as `NEXGILE_LOAD_USER_PASSWORD` (Aryan arranges).
- Staging access that can create and destroy load generators, the monthly load-testing budget, and read access to the
  billing export (Aryan).
- From OPS-08 itself: `infra/tofu/modules/load-generators/`, the fake model in OPS-03's staging deploy, staging
  sign-in through OPS-03's `signIn`, server metrics from OPS-04's store, `.github/workflows/load-weekly.yml`.
