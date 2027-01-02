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

The cap is what the runner hosts run at the most hosts the pool may scale to. On the local stack
([load tests](#load-tests)), OPS-08 measured `small` runners (1 vCPU, 2 GiB) at 0.14 vCPU and 460 MiB at p95 through
scripted turns, and at up to 1.01 vCPU just after starting. A runner uses its whole vCPU at its busiest, and its
requests equal its limits (RUN-09). Memory does not bind: 7 runners, each with the sandbox's 256 MiB, take 15.75 of a
host's 32 GiB. So a host fits its vCPUs less one kept for the node: 7 on an 8-vCPU host and 15 on a 16-vCPU host. That
holds on hosts with one thread per core; on hosts with two, AWS keeps each sandbox to whole cores and a host fits about
half as many ([#589](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/589)).

| Environment | Runner hosts (OPS-11) | `PLATFORM_MAX_RUNNING_RUNNERS` (OPS-08) | Set in |
|---|---|---|---|
| development, test | the developer's Docker | 10 (default) | nothing; lower it in `infra/.env.local` to try the refusal ([local-stack.md](local-stack.md)) |
| staging | up to 4 × `8-vcpu-32-gb` | 28 (7 × 4) | `api.max_running_runners` in `infra/tofu/envs/staging/terraform.tfvars` and `tests/compose/staging.tfvars` |
| production | up to 20 × `16-vcpu-64-gb` | 300 (15 × 20) | `api.max_running_runners` in `infra/tofu/envs/production/terraform.tfvars` and `tests/compose/production.tfvars` |

A larger or smaller host pool changes the cap in the same pull request, and staging's L3 with OPS-11's real hosts
(#580 A) confirms runners per host.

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
continues the same chat. The project chat says the same of an answer of the coordinator, with **Retry**, and a thread
that had not reported yet is reported as failed with these words. Each turn gets the whole limit again. The desktop app
has no limit.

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
| Runners of one organisation at once | `PLATFORM_DEFAULT_MAX_RUNNING` (3), or `runners.running.max` of its plan | [workspaces-and-runners.md](workspaces-and-runners.md) |
| One runner's size | its resource class (`small`, `medium`, `large`) | [workspaces-and-runners.md](workspaces-and-runners.md) |
| A forgotten runner | the workspace's idle stop (`idleStopMinutes`, 5 to 240, default 30; 5 after a wake by the clock or a Git event that nobody saw) | [workspaces-and-runners.md](workspaces-and-runners.md) |
| A forgotten page, test server, debug session or question | 10 minutes, 2 hours, 2 hours, 16 hours | [what only stands there](workspaces-and-runners.md#what-only-stands-there) |
| One runaway turn | `RUNNER_MAX_TURN_MINUTES` | this page |
| Host pool | `runner_hosts.max_hosts` | [runner-hosting.md](runner-hosting.md) |
| Spend alerts | `monthly_budget_usd`; a day that cost more than 150 percent of the 7 days before (`EnvironmentCostAnomaly`, ticket, [cost.md](../runbooks/cost.md)) | `infra/tofu/modules/budgets`; `infra/observability/alerts/cost.yaml` |

## Load tests

OPS-08 (#398) measures what one environment carries, with the scenarios, thresholds and tooling in
[infra/load/](../../infra/load/README.md) (`bun run load:run`, `bun run load:check`, `bun run load:weekly`,
`bun run load:cost`). Its findings are filed as #588 to #591 and #593.

**Where they ran.** Every scenario ran on the local stack: `bun run cloud:dev` with container runners and OPS-04's
local store (`--profile=otel`), at scale 0.05 (one twentieth of the beta load) unless the table says otherwise. The
machine has 4 vCPUs (Intel Xeon, 2.3 GHz), 15.7 GiB of memory, Docker Engine 29.9.3 and Bun 1.4.4, and it runs the
database, platform-api, the runners, OPS-04's store and the driver at once. The staging runs at beta scale wait for the
load people, the load generators and the staging fake model (#580 A). Until then the capacity figures below are these
local numbers, labelled local and Proposed, and staging replaces them.

| Scenario | Load (local) | Result | Measured | File |
|---|---|---|---|---|
| L1 API | 10 requests/s for 120 s, 1,200 requests | passed | p95 7.4 ms, p99 9.8 ms, no errors, no 429 | [2026-12-10-L1-local](../../infra/load/results/2026-12-10-L1-local.json) |
| L2 Gateway | 100 connections to 5 runners, 1 call/s each for 120 s | passed | round trip p95 1.8 ms, the gateway's added latency p95 0.1 ms, no unexpected disconnect | [2026-12-10-L2-local](../../infra/load/results/2026-12-10-L2-local.json) |
| L3 Runners | 5 runners, a turn every 30 s for 300 s, 50 turns | passed | task start p95 14 ms, no lost turn, none killed for memory; a runner's CPU p95 0.14 vCPU (0.39 at the most), memory p95 460 MiB | [2026-12-10-L3-local](../../infra/load/results/2026-12-10-L3-local.json) |
| L4 Wake storm | 5 stopped workspaces opened within 3 s; then the cap lowered to admit 2 | passed | wake p50 6.7 s, p95 7.3 s; 2 admitted, 3 refused `capacity_full`, the slowest refusal in 137 ms | [2026-12-10-L4-local](../../infra/load/results/2026-12-10-L4-local.json) |
| L5 Soak | 3 requests/s, 30 tabs and 2 runners for 30 minutes (warm-up 8), 120 turns | passed | the largest memory growth after the warm-up 3.3 percent (a runner; platform-api 0.9), no SLO alert, no runner leaked or left running | [2026-12-10-L5-local](../../infra/load/results/2026-12-10-L5-local.json) |
| L6 Co-editing | 125 editors on 11 documents, 1 edit/s each for 120 s | passed | propagation p95 6.8 ms, every client's document equal to the server's, none lost | [2026-12-10-L6-local](../../infra/load/results/2026-12-10-L6-local.json) |
| L7 MCP | 5 clients, 2 requests/s each for 120 s, 1,200 calls | passed | p95 23.7 ms, no errors | [2026-12-10-L7-local](../../infra/load/results/2026-12-10-L7-local.json) |
| L8 Failure | L1's rate and 80 tabs; the API killed, then the runners' host | passed | API errors over 2.4 s after the kill, tabs back within 25.5 s; 5 threads resumed, no turn lost; the host's tabs back in 92 s ([#591](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/591)) | [2026-12-10-L8-local](../../infra/load/results/2026-12-10-L8-local.json) |
| L9 Events, mail and files | 3 runners × 2 events/s, 1 upload/s of 1 MB, for 120 s | passed | events accepted p95 46 ms, notifications p95 61 ms, none missing; oldest email 4.9 s; upload ready p95 1.1 s; storage use equal to its objects | [2026-12-10-L9-local](../../infra/load/results/2026-12-10-L9-local.json) |
| GA (`--scale 0.01`) | 10 requests/s, 100 WebSockets, 5 runners and 2 documents of 50 editors together for 120 s, in 5 driver processes | passed | API p95 11 ms, round trip p95 3.9 ms, task start p95 15 ms, propagation p95 7.6 ms, the driver's loop lag p95 2 ms | [2026-12-11-GA-local](../../infra/load/results/2026-12-11-GA-local.json) |

The kept files hold every threshold, the server's metrics from OPS-04's store and the run's log. L1 to L8 ran at
82de96b8 without local changes, L9 and GA at b53d7b86. Other kept runs:

- **L1 step-up:** [200](../../infra/load/results/2026-12-10-L1-local-step-200.json),
  [600](../../infra/load/results/2026-12-10-L1-local-step-600.json) and
  [900](../../infra/load/results/2026-12-10-L1-local-step-900.json) requests a second (below).
- **The weekly regression, run twice:** [L1](../../infra/load/results/2026-12-10-L1-local-weekly-1.json) and
  [L2](../../infra/load/results/2026-12-10-L2-local-weekly-1.json), then
  [L1](../../infra/load/results/2026-12-10-L1-local-weekly-2.json) and
  [L2](../../infra/load/results/2026-12-10-L2-local-weekly-2.json), each compared with the runs before it.
- **The slowed handler:** a 100 ms sleep in `orgs.members.list`
  ([result](../../infra/load/results/2026-12-10-L1-local-slowed-handler.json)). L1's p95 went to 106 ms. That is
  within its 300 ms budget, so `load:check --baseline` catches it: "measured 106.1 ms, median of 2 earlier runs
  6.80 ms".
- **L3 with DeepSeek** ([result](../../infra/load/results/2026-12-10-L3-local-deepseek.json)): 2 runners for 4
  minutes, every turn through a loopback forwarder that holds the key. 16 of 16 turns, turn p95 4.0 s.
- **L3 right after start** ([result](../../infra/load/results/2026-12-10-L3-local-short.json)): a 2-minute run whose
  runners peaked at 1.01 vCPU.
- **Runs that failed, kept for what they found:**
  - [L9 with 455 members per organisation](../../infra/load/results/2026-12-10-L9-local-455-members.json): events
    p95 210 ms ([#593](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/593)).
  - [GA in one driver process](../../infra/load/results/2026-12-10-GA-local-one-process.json): the driver's loop lagged
    1.1 s.

### Capacity findings (local, Proposed until staging)

| Figure | Value | How it was measured |
|---|---|---|
| Requests a second per API instance | about 600 at 1 vCPU (p95 15 ms, 0.56 cores) | L1 stepped from 50 to 900 requests a second for 60 s each. At 900 the instance's 20 database connections were all in use with up to 145 requests waiting, and p95 rose to 149 ms while the API used only 0.65 cores; by CPU alone it would reach about 750 at 70 percent. platform-api is one Bun process, so its JavaScript uses one core: a 2-vCPU instance serves no more ([#588](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/588)) |
| Connections per gateway instance | not set by the local runs | L2 holds 100 connections locally (PLT-08's 20 a workspace on the 5 runners a local run holds). Over five runs, platform-api's memory moved by −67 to +75 KiB a connection, which is within the instance's own variation. The gateway's added latency stayed at 0.1 ms p95. Staging's L2 (2,000 connections over 100 runners) measures it (#580 A). Until then PLT-08's limits bind first: 10 a person, 20 a workspace, 200 an organisation |
| Runners per host | 7 small runners on an 8-vCPU host, 15 on a 16-vCPU host, with one thread per core | L3: through scripted turns a small runner used 0.14 vCPU and 460 MiB at p95 (0.39 vCPU and 468 MiB at the most); a 2-minute run that caught the runners just after starting measured up to 1.01 vCPU. Requests equal limits (RUN-09), so a host fits its vCPUs less one kept for the node. Memory does not bind (7 × 2.25 GiB of 32). On hosts with two threads per core a sandbox gets whole cores only with CPU requested in pairs, which fits 3 per 8-vCPU host ([#589](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/589)) |
| Database headroom | 0.23 cores at 200 requests a second, 0.74 at 600; 41 of 100 connections | PostgreSQL's CPU during the L1 step-up (`docker stats`, p75), the connections from OPS-04's store. Staging's db.t4g.large (2 burstable vCPUs at a 30 percent baseline, 0.6 vCPU sustained) carries beta's 200 requests a second but not 600. Production's db.m7g.xlarge (4 vCPUs, not burstable) carries GA's 1,000 (about 1.2 cores) |
| First bottleneck | the API instance's database pool | as above: past about 600 requests a second, requests wait for one of `DATABASE_POOL_MAX`'s 20 connections while CPU is at 0.56 to 0.65 cores, before the autoscaler's 70 percent target. Issue [#588](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/588) |

Other findings:

- **Runner memory per turn** ([#590](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/590)). A
  per-process trace of two load runners over 34 turns each found the `cloud-runner` process growing about 0.33 MiB
  a turn, steadily, while the agent's memory swings with its garbage collector. That is about 80 times what the session
  stores on disk. It would add about 0.9 GiB to a runner busy for 24 hours. L5 now measures each runner as its
  processes' resident memory (`docker top`), the same measure as platform-api's, and records the steepest runner's
  trend in MiB an hour: 51 MiB an hour in the 30-minute soak, a turn every 30 s.
- **Host loss** ([#591](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/591)). When L8 kills the
  load runners' host, every thread resumes with no turn lost. The host's tabs came back after about 92 s, because the
  replacement runner waited out the dead runner's 90-second volume lease (RUN-04). Since then platform-api tells the
  replacement which runners it saw end, and their lease no longer holds; the 90 s remain for a host that only stopped
  answering. L8's 30-second budget applies to the API kill, whose tabs come back within 25 s.
- **Notifications check every member** ([#593](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/593)).
  A runner event that notifies (`thread.*`) checks each member of its organisation for `workspace.connect`, one at a
  time, inside the event's transaction. With 455 members per organisation (after the L1 step-up's load people), each
  such event took 135 to 260 ms, and L9's events p95 was 210 ms against 200. With 55 members it was 46 ms. About
  0.4 ms a member: an organisation of 2,000 would spend 0.8 s on each.
- **The load driver itself** (GA). With L1, L2, L3 and 100 co-editors in one process, the driver's event loop lagged
  1.1 s, and it reported API requests the server answered in 89 ms as 1.2 s. GA now runs each part in a process of its
  own, as staging's generators are machines of their own, and fails when a co-editing process lags more than 50 ms
  (p95). Each document of 50 editors costs the driver about 0.3 cores, so GA at `--scale 0.2` (42 documents) needs
  about 13 cores of generators for co-editing alone.
- **Fixed during OPS-08:**
  - The notification stream dropped notifications whose transactions committed out of order (found by L9, cc6fc530b).
  - A dead instance's gateway rows kept counting against PLT-08's limits for 90 s, refusing reconnects (found by L8,
    now 25 s, a55a15577).
  - GA's own gateway part and L3's sessions went over PLT-08's 20 connections a workspace (02bdb53a7).
- **HND-01's limits and L7.** 600 tool calls and 60 changes an hour per token, 1,200 requests an hour per person and 600
  a minute per address are far under L7's 7,200 an hour per client. Staging's L7 needs the `MCP_*` settings raised for
  the run and the generators spread over 20 addresses or more (#580 A).

### One very large product with forty people

S1 plays forty people in a product with 1,000 features for an hour, with three long runs beside them
([what is in it, the numbers and what it found](../test-scenarios/depth/walks/large-product.md)). The API and the worker had
one core each (Intel Xeon, 2.10 GHz), PostgreSQL two. `2026-12-31-S1-local.json` in `infra/load/results/` holds the hour.

| What | Used in the hour | What to give |
|---|---|---|
| Processors of the API | 29 percent of one core | One core that is there all the time: one program uses one core, and a busy second fills it |
| Processors of the worker | 12 percent of one core | A quarter of a core |
| Processors of PostgreSQL | 72 percent of one core, 164 percent in the busiest half minute | Two cores that are there all the time |
| Memory of the API | 1,508 MiB, of which it keeps 560 | 2 GB |
| Memory of the worker | 915 MiB | 1 GB |
| Connections of both programs | 73 | `DATABASE_POOL_MAX` 20 for each, and `max_connections` 200, as they are |
| Memory of these connections | 6.5 GB | 12 GB for PostgreSQL with 1 GB of `shared_buffers` ([the memory of a connection](database.md#the-memory-of-a-connection)) |
| The product itself | 163 MB with its indexes | Nothing: a hundred such products need 16 GB of disk |

**In money**, with [Fly.io's prices](https://docs.fly.io/about/pricing) of 31 December 2026 for Machines that run all month:

| Machine | Today on staging | For forty people in such a product |
|---|---|---|
| PostgreSQL | 2 shared CPUs, 4 GB, about US$25 | `performance-2x` with 12 GB, about US$114 |
| API | 2 shared CPUs, 2 GB, together with the worker, about US$13 | `performance-1x` with 2 GB, about US$33 |
| Worker | in the API's Machine | `shared-cpu-2x` with 2 GB, about US$13 |

A shared CPU of Fly.io may work 6.25 percent of the time for long, and more only for [some minutes](https://docs.fly.io/machines/cpu-performance). That
carries staging and small teams. With forty people at work PostgreSQL needs six times as much all day, so the pages would get slow after the first
minutes; and their connections do not fit into 4 GB. This was calculated from the hour above and not tried on Fly.io.

**What protects it.** These limits hold for each product and person, and were not in the way of anybody in the hour:

- 1,000 features and 1,000 designs in a project, and six branches of a run that write at the same time ([limits.md](limits.md));
- a statement ends after 15 seconds (`DATABASE_STATEMENT_TIMEOUT_MS`), and its connection is free again;
- in a crowd, what changed elsewhere reaches an open page within half a minute and not at once
  ([when many people are at work](../specs/editing.md#when-many-people-are-at-work)): without it, seven of ten questions to the server came from pages that were open already;
- a plan of PostgreSQL that answers far too late is thrown away by itself ([database.md](database.md)), with the warning `db_plans_anew` in the log.

When the pages get slow with many people, look at the processors of PostgreSQL first, then at those of the API. A second Machine for the API helps when
its core is full; it opens 20 more connections, which take about 90 MB each.

### Values chosen

| Setting | Staging | Production | Why |
|---|---|---|---|
| API instances (OPS-02's `api`) | 1 vCPU, 2 GiB, 1 to 2 | 1 vCPU, 2 GiB, 2 to 10 (was 2 vCPU and 4 GiB) | about 600 requests a second each: staging 1,200 against beta's 200, production 6,000 against GA's 1,000. One vCPU, as one Bun process uses one core and a 2-vCPU instance would never reach the autoscaler's target |
| API autoscaling | 70 percent CPU (unchanged) | 70 percent CPU (unchanged) | the pool runs out first; [#588](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/588) proposes a larger pool, or scaling on `db_pool_waiting` |
| Runner hosts (OPS-11's `runner_hosts`) | 1 to 4 × `8-vcpu-32-gb` (unchanged) | 2 to 20 × `16-vcpu-64-gb` (unchanged) | staging's 4 hosts run 28 runners, so beta-scale L3 (100 runners) on staging needs `max_hosts` 15 for the run (#580 A); GA's 500 runners need 34 production hosts, an OPS-10 decision, and the launch stage caps production lower until then |
| `PLATFORM_MAX_RUNNING_RUNNERS` | 28 | 300 | 7 × 4 and 15 × 20 ([the cap](#the-value-per-environment)) |

### Cost (M3, Proposed until the billing export)

The cost model `bun run load:cost` multiplies what the runs measured by list prices (`infra/load/prices.json`, aws
us-east-2, read 10 December 2026, on demand) for staging's sizes. The billing export by the `nexgile:env`,
`nexgile:org-id` and `nexgile:workspace-id` tags, and the monthly load-testing budget, are #580 D. Until they exist the
figures are Proposed, and Aryan accepts them or the targets there.

| Figure | How measured (local runs) | Target (Proposed, Aryan confirms) | Model (Proposed) |
|---|---|---|---|
| Fixed monthly cost per environment | cluster, 1 API instance of 1 vCPU, 1 runner host of 8 vCPU, the database and 50 GB, a load balancer, 2 NAT gateways; observability and outside tools left out | recorded, no target | 681 USD a month |
| Cost per idle (stopped) workspace per month | 10 GiB volume provisioned, plus 0.34 GiB used stored once as snapshots and once as their copies (OPS-06) | US$1.00 or less | 0.83 USD a month |
| Cost per active runner-hour | one host of 8 vCPU with Auto Mode's fee over the 7 small runners it fits at RUN-09's limits, plus the volume's hour; measured use of an active runner: 0.14 cores and 460 MiB (p95) | US$0.10 or less | 0.0753 USD an hour |
| Cost per 1,000 API requests | L1's 0.94 ms of API CPU a request at 600 requests a second: 600 requests a second per 1-vCPU instance (the step-up's last rate before requests waited for its database pool), plus the database's share at its measured CPU | recorded | 0.00006 USD |
| Model cost | zero while customers bring their own keys (RUN-11) | n/a | n/a |

The model's command: `bun run load:cost --l1 infra/load/results/2026-12-10-L1-local-step-600.json --l3
infra/load/results/2026-12-10-L3-local.json --volume-used-gib 0.34 --db-cores 0.74 --api-max-rps 600`. The volume's
used size is a load workspace's upper layer after its runs (367 MB), and the database's cores are PostgreSQL's at 600
requests a second.

- **Fixed cost and the budget.** Staging's smallest footprint costs more than D2's suggested US$500 a month, mostly the
  one runner host `min_hosts` keeps (about US$380). A staging that may scale its runner hosts to zero when nothing runs
  would cost about US$300 (#580 D).
- **No runner host is kept on AWS.** `runner-hosts/aws` sets only a maximum on its Auto Mode node pool, which removes
  an empty host after 10 minutes, so `min_hosts` is not held: an idle staging runs no runner host, and the fixed figure
  above overstates it by about US$380. The same goes for production's two-host minimum, which the module's contract
  asks for but the AWS folder does not yet enforce. Lean staging (2026-12-15: one NAT gateway, `db.t4g.medium`) is
  about US$395 a month idle in the AWS setup checklist's estimate, which also counts the system and API nodes, WAF,
  keys, secrets, logs and public addresses (observability and outside tools left out).
- **The daily cost alert.** `EnvironmentCostAnomaly` (ticket, [cost.md](../runbooks/cost.md)) fires when a day costs more
  than 150 percent of the seven days before. Its promtool test runs on a synthetic cost series
  (`infra/observability/alerts/tests/cost.test.yaml`). The real series, `nexgile_environment_cost_daily_usd` from the
  billing export, is #580 D.
