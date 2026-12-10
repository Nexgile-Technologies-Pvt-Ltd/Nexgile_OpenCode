# Capacity and cost

How many runners an environment runs at once, how long one agent turn may run, and what the edge refuses before
platform-api (OPS-13, #464). Together they bound what one environment can spend on runner hosts in an hour, whatever
the organisations in it do. The per-organisation limits (`PLATFORM_DEFAULT_MAX_WORKSPACES`,
`PLATFORM_DEFAULT_MAX_RUNNING`) and every rate limit are in [limits.md](limits.md); plans replace the per-organisation
ones with PLT-11.

## The cap on running runners

`PLATFORM_MAX_RUNNING_RUNNERS` is the most runners the whole environment runs at once, across every organisation.
platform-api refuses to start in staging and production without it; development and test default to 10.

- **What counts.** A workspace holds a runner while it should run and has not failed, or while it is still stopping
  (the rule of PLT-07's per-organisation `countRunning`; `holdsRunner` in
  `apps/platform-api/src/modules/runners/capacity.ts`, and the SQL function `runner_capacity_holds` of migration
  0022). A stopped, failed or deleted workspace does not count.
- **Where it is checked.** Every create, start and wake (the person's start, the gateway's wake when someone opens a
  stopped workspace, a scheduled wake, the agent's own workspaces) locks the one row of `runner_capacity` with
  `SELECT … FOR UPDATE` in the transaction that asks the workspace to run, after the organisation's own limits.
  Concurrent wakes across organisations are therefore checked one after the other and cannot pass the cap together
  (`apps/platform-api/test/capacity.integration.ts`: ten organisations start at once against a cap of two, twenty
  times, and exactly two start each time; `src/modules/runners/__tests__/capacity.test.ts` runs the same race against
  an in-memory count; `test/gateway.integration.ts` opens a stopped workspace at the cap and gets 4102
  `workspace_capacity`). A workspace that already holds a runner (a second start, a wake of a starting workspace) is
  not checked again.
- **How it is counted.** A trigger on `workspaces`, deferred to the end of each transaction, keeps the count, so every
  path that changes a workspace (the API, the reconciler, deletions, an older release during a deploy) moves it. The
  job `runners.capacity` recounts it every minute on the worker role and repairs a count changed by hand.
- **Over the cap.** 503 `capacity_full` with `Retry-After: 60` and `details: { max, retryAfterSeconds: 60 }`; the web
  app shows `cloud.capacity.full` ("Nexgile Cloud is at capacity. Try again in a minute."). Opening a stopped
  workspace closes the gateway connection with 4102 `workspace_capacity`, and a scheduled wake is tried again 5
  minutes later. A create past the cap creates nothing.
- **Metrics.** `capacity_running_runners` (the count, every minute), `capacity_max_running_runners` (the setting) and
  `capacity_rejected_total` (refusals); in the SLO table of [observability.md](observability.md) as
  `nexgile.capacity.running_runners` and `nexgile.capacity.rejected`. OPS-04 tickets when running runners stay at 80
  percent of the cap for 15 minutes.

### The value per environment

The cap should be what the runner hosts can run at the most hosts the pool may scale to. Until OPS-08 measures real
workspaces, the Proposed values are the hosts' vCPUs at the default resource class (`small`, 1 vCPU and 2 GiB):

| Environment | Runner hosts (OPS-11, Proposed) | `PLATFORM_MAX_RUNNING_RUNNERS` (Proposed) | Set in |
|---|---|---|---|
| development, test | the developer's Docker | 10 (default) | nothing; lower it in `infra/.env.local` to try the refusal ([local-stack.md](local-stack.md)) |
| staging | up to 4 × `8-vcpu-32-gb` | 32 | `api.max_running_runners` in `infra/tofu/tests/compose/staging.tfvars`, `envs/staging` with OPS-02 M2 |
| production | up to 20 × `16-vcpu-64-gb` | 320 | `api.max_running_runners` in `infra/tofu/tests/compose/production.tfvars`, `envs/production` with OPS-02 M2 |

OPS-08 replaces these with measured values: the runners one host runs at the p95 CPU and memory of real workspaces,
times the most hosts the budget (`monthly_budget_usd`, OPS-02's `budgets` module) pays for. A larger or smaller host
pool changes the cap in the same pull request.

In production, the launch stage sets the cap below what the hosts can run (the owner's decision on #464; the stage
limits of [docs/launch/cloud.md](../launch/cloud.md#stages), confirmed on #422): 20 or less in the closed beta, 50% of
OPS-08's measured capacity in the open beta, and the measured capacity at general availability. The stage-change pull
request sets `api.max_running_runners` to the new stage's value, and launch gate G10 checks the cap the launch status
reports.

## How long one turn may run

`RUNNER_MAX_TURN_MINUTES` (platform-api, default 240, 1 to 1,440) is passed to every runner as
`NEXGILE_RUNNER_MAX_TURN_MINUTES`. A turn (from a message to the agent's answer) that runs longer is stopped as the
person's Stop stops it: what the agent wrote stays, the chat shows `cloud.task.durationLimit` ("This task was stopped
at the 240-minute limit for one task in Nexgile Cloud. Send a message to continue from here."), and the next message
continues the same chat. Each turn gets the whole limit again. The desktop app has no limit.

A runner that keeps working because a person keeps sending messages is still bounded by the idle stop and by the
cap above; the turn limit bounds one runaway turn (an agent in a loop, a command that never returns).

## The edge

The load balancer or WAF in front of platform-api (OPS-02's `api-service` module, its `edge` output) refuses before
platform-api sees the request:

- more than 1,200 requests per minute from one client IP across all paths (429);
- a body over 50 MB (413).

Neither may be looser (the module's validation). In staging only, `edge_allowed_cidrs` lets OPS-08's load-test
generators, and OPS-15's penetration testers during their window, past the rate limit (never the body limit);
production refuses any entry. The staging check (1,500
requests a minute from one address, refused above 1,200 without platform-api's `http_requests_total` rising) runs
once OPS-02's staging base is applied.

## What bounds the cost

| What | Bound | Where |
|---|---|---|
| Runners at once | `PLATFORM_MAX_RUNNING_RUNNERS` | this page |
| Runners of one organisation at once | `PLATFORM_DEFAULT_MAX_RUNNING` (3) until PLT-11 | [workspaces-and-runners.md](workspaces-and-runners.md) |
| One runner's size | its resource class (`small`, `medium`, `large`) | [workspaces-and-runners.md](workspaces-and-runners.md) |
| A forgotten runner | the workspace's idle stop (`idleStopMinutes`, 5 to 240, default 30) | [workspaces-and-runners.md](workspaces-and-runners.md) |
| One runaway turn | `RUNNER_MAX_TURN_MINUTES` | this page |
| Host pool | `runner_hosts.max_hosts` | [runner-hosting.md](runner-hosting.md) |
| Spend alerts | `monthly_budget_usd`; a day that cost more than 150 percent of the 7 days before (`EnvironmentCostAnomaly`, ticket, [cost.md](../runbooks/cost.md)) | `infra/tofu/modules/budgets`; `infra/observability/alerts/cost.yaml` |

## Load tests

OPS-08 (#398) measures what one environment carries, with the scenarios, thresholds and tooling in
[infra/load/](../../infra/load/README.md) (`bun run load:run`, `bun run load:check`).

**Local runs (M1).** Against `bun run cloud:dev` with container runners, at scale 0.05 (one twentieth of the beta
load). They check the tooling and the scenarios, not capacity: one machine runs the database, platform-api, the
runners and the driver at once, so their numbers set no limit and no autoscaling bound.

| Scenario (local, 0.05) | Run | Result | Measured |
|---|---|---|---|
| L1 API | 120 s, 10 requests/s from 5 people, 1,200 requests | passed | p95 8.7 ms, p99 10.9 ms, no errors, no 429 |
| L2 Gateway | 60 s, 100 connections to 5 runners from 10 people, 6,000 calls | passed | round trip p50 1.2 ms, p95 3.5 ms, p99 5.4 ms; connect p95 55 ms; no disconnect, no error |
| L3 Runners | 120 s, 5 runners, 20 turns | passed | task start p95 17 ms; turn p95 8.0 s (the fake model's 2 to 10 s); no lost turn; none killed for memory; 40 of 80 tool calls failed in the sandbox |

L1 ran on 30 November 2026 at 8d8b1250, L2 and L3 on 1 December at 713c2472, on one 4-vCPU machine (Docker Engine
29.9.3). Until 6d90486b (RUN-16), platform-api started runners without RUN-09's profile and their sandbox could not
start, so L2 opened none of its connections (#501). The failed tool calls are the scripted `bash` steps: the Docker
provider deletes the runner's bootstrap folder once the runner registers, and the sandbox then cannot hide that mount
point (#474); the turns complete without them.

**Staging runs (M2, beta scale).** Per-instance capacity (requests per second per API instance at 70 percent CPU,
connections per gateway instance), runners per host at RUN-09's limits, database headroom, the first bottleneck found
and the issue filed for it, and from those the autoscaling bounds and the measured `PLATFORM_MAX_RUNNING_RUNNERS` that
replace the Proposed values above. They wait for the load people and the staging load budget ([what M2 needs](../../infra/load/README.md#what-m2-and-m3-need)).

**Cost (M3).** From the billing export by the `nexgile:env`, `nexgile:org-id` and `nexgile:workspace-id` tags over the
L3 and L5 windows and a quiet staging week:

| Figure | How measured | Target (Proposed, Aryan confirms) | Measured |
|---|---|---|---|
| Fixed monthly cost per environment | control plane, database, load balancer, observability, outside tools | recorded, no target | M3 |
| Cost per idle (stopped) workspace per month | volume plus snapshots plus copies (OPS-06) | US$1.00 or less | M3 |
| Cost per active runner-hour | host compute share plus volume share | US$0.10 or less | M3 |
| Cost per 1,000 API requests | API and database share at L1 | recorded | M3 |
| Model cost | zero while customers bring their own keys (RUN-11) | n/a | n/a |
