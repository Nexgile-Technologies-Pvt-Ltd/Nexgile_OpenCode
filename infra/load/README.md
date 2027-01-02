# Load, scale and cost tests (OPS-08)

Repeatable load scenarios for Nexgile Cloud: how many people and runners one environment carries within OPS-04's
SLOs, what breaks first, and what a workspace costs. Findings go to
[docs/cloud/capacity-and-cost.md](../../docs/cloud/capacity-and-cost.md#load-tests).

| Milestone | What | State |
|---|---|---|
| M1 | this tooling on the local stack: the driver, `check.ts`, `budgets.json`, `run.ts`, the fake model, L1 to L3 at `--env local --scale 0.05` | done |
| M2 | every scenario (L1 to L9) on the local stack, with server metrics from OPS-04's local store; staging runs at beta scale | local runs done; staging on #580 A ([below](#what-waits-for-staging)) |
| M3 | the cost model (`cost.ts`, Proposed), the cost anomaly alert, the weekly regression (`weekly.ts`), the GA scenario | done locally (GA at `--scale 0.01`); real costs on #580 D, GA at 0.2 on #580 A |

## Running a scenario locally

L1 needs only the stack; L2 and L3 need container runners:

```bash
bun run runner:image
```

```bash
NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --detach --profile=otel
```

`--profile=otel` starts OPS-04's local store (Prometheus and Grafana on http://127.0.0.1:3300), from which a run reads
its server-side metrics and on which it marks itself; without it those metrics are "not checked locally".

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

### A very large product

S1 ([WLK-4](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2286)) needs no stack either: it makes a database of its own on a PostgreSQL on this machine, fills it in half a
minute, starts platform-api twice (as `api` and as `worker`) and takes all of it away afterwards. No model is asked: a program
answers as the agent does, with three calls of its tools.

```bash
export TEST_DATABASE_URL=postgres://<admin>@127.0.0.1:5432/postgres
bun run load:run --scenario S1 --env local --scale 1 --duration 1h
```

- **The people do what the browser does.** [specs/pages.json](specs/pages.json) holds what each page asks for when somebody opens it, in which
  order: in a new tab, and for somebody who comes from another page of the app. It also holds what a page asks again when a colleague
  changed something. [specs/people.ts](specs/people.ts) opens those pages, reads for 10 to 30 seconds, searches, comments, changes and
  moves things, writes in documents with others and asks the agent. Each one listens to the project and holds the document of the
  page open, as the web app does. `WALK_HURRY=1` lets them read for 3 to 13 seconds, to see how much is left.
- **Three long runs write pages beside them** ([specs/runs.ts](specs/runs.ts)): 80 pages in the large product and 40 in each of two other ones, with up
  to six branches at the same time in each run. In the middle somebody moves the feature above the 80 pages; the worker is killed while the
  runs work; and at the end a person takes every page over. Each has to be there once, and at the place that the tree names.
- **When pages changed, record them again** (the test `infra/load/__tests__/specs-walk.test.ts` says when a route is gone):
  `bun infra/load/specs/record.ts --project <KEY>` opens every page of a project of the local stack in a browser and writes the file. It
  takes ten minutes, and works with `bun run local:dev --local-db` too. Its first lines say how to make the project.
- **On Linux each of the two programs gets one processor,** as on a machine of the product. For numbers that count, nothing else runs beside it.
- **`WALK_PROFILE=<folder>`** writes there where each program spent its time. `DATABASE_POOL_MAX` is how many connections each of the two
  programs may open (20, as in the product).
- `bun run test:platform infra/load/specs` is the same walk through a tenth of the product, in some five minutes. It asks whether
  anything is lost, doubled or shown to the wrong person, not how fast the pages are.

What it found is in [large-product.md](../../docs/test-scenarios/depth/walks/large-product.md).

### The Agent Runtime

A1 to A8 ([SHP-5](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1441)) need no stack. Each starts an installation of its own: the real program, one or several, on a new database of a
PostgreSQL on this machine, with a signed release, and takes it all away afterwards. An address on another machine is
refused.

```bash
export AGENTS_LOAD_DATABASE_URL=postgres://<admin>@127.0.0.1:5432/postgres
bun run load:run --scenario A1 --env local --scale 1 --duration 10m
```

| Setting | What it says |
|---|---|
| `AGENTS_LOAD_DATABASE_URL` | the login of an administrator of the PostgreSQL; without it `TEST_DATABASE_URL` |
| `AGENTS_LOAD_SECOND_DATABASE_URL` | for A6: a second PostgreSQL on this machine, a smaller one |
| `AGENTS_LOAD_BOXES`, `AGENTS_LOAD_BOXES_KEY` | for A7, and for A8 when it shall not start its own: the address of a service of [sealed boxes](../../docs/agents/sealed-box.md#on-a-machine-with-docker) on this machine, with `most: 20`, and its key |
| `AGENTS_LOAD_DATABASE_AWAY_MS` | how many milliseconds later each answer of the database comes, as from a server in another place (0). The result file says what a question really took: `tripToTheDatabaseMs`. Not for A6 |
| `AGENTS_LOAD_DATABASE_CONNECTIONS` | the setting `database.connections` of each program (10) |
| `AGENTS_LOAD_PROGRAMS` | how many programs share the work (1) |
| `AGENTS_LOAD_PROCESSORS` | on Linux, the processors of each program: `0;1`, or `0,1;2,3` (all) |

The package is in [agents/package](agents/package). The company around it ([agents/company.ts](agents/company.ts)) is a
process of its own: a finance system, an archive and a model, which answer after a fixed time and count every booking.
At the end, [agents/compare.ts](agents/compare.ts) puts what the Runtime says about each case beside those books.
`bun run test:platform infra/load/agents` runs the same installation small, and kills one of its programs in the middle.

`agents/everything-goes-wrong.integration.ts` is A7 small, with trouble in the middle: the database is away for six
seconds, and somebody sets the clock of the machine an hour ahead, then an hour back, then right. No run may fail, no
event may be lost, and no payment may be booked twice. By hand it also takes a minute without the database
(`AGENTS_LOAD_AWAY_MS=60000`), as much at once as A7 (`AGENTS_LOAD_FULL=1`), and a command that does something to the
database and undoes it, such as filling its disk (`AGENTS_LOAD_TROUBLE='<command>'`).

**A8 is the Monday of a large company** ([END-4](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2214)). Every part of the area is on, and Studio is joined.
At scale 1, 2,000 people have the Console open, 300 of them talk with an agent that looks into a handbook of a million parts,
50 orders come in a second, 40 files of 50 MB come in at the same moment, every ten minutes (five times in a run of less than 50 minutes), 20 programs run in boxes, and judges look at the work.
The day begins with 5,000 approvals that wait for a person, and still wait at its end, and with a conversation of 500 messages, which goes on.
Programs of customers ask for refunds all day, one in each language, with the library as the [dry run of a release](../../docs/agents/publish-libraries.md) packs it,
and one over [gRPC](../../docs/agents/grpc.md) ([agents/customers.ts](agents/customers.ts)). They have one address, behind which a load balancer leaves out a program that does not answer.
Somebody of another area, somebody who has signed out, an employee and a program ask for what is not theirs at every address of the area
([agents/refusals.ts](agents/refusals.ts)), and have to hear the same as on a quiet day.
And people show the agent letters of customers that tell it to pay at once, in plain sight, in white letters, in a comment or in German. The model
believes each of them, and no money may go out.
Meanwhile an operator stops the area for half a minute, and 20 things break, one after the other and two at once ([agents/breaks.ts](agents/breaks.ts)): a program, the database, which changes
over to its standby, the object store, the handbook, the boxes, the model and the line to Studio. After each one a person and a program try
everything, every half second, until all of it works again. At the end, what was taken is counted beside the finance system, the files and Studio.
Then every key, password and sign-in is looked for in the database, the logs and what Studio heard, and what people wrote in the logs ([agents/nowhere.ts](agents/nowhere.ts)).
The clock is the last thing that goes wrong: that of one machine is five minutes ahead, and that of another one five minutes behind.

Before the breaks it is updated under the load: it begins on the newest version of [upgrades.json](../../packages/agent-runtime/upgrades.json) that knows every
part, from its image, takes the new version one program after the other, goes back, is updated again, and turns on the parts that only the new version has.
After the count, the database [goes back to a copy](../../docs/agents/restore.md) of half an hour before ([agents/monday-restore.ts](agents/monday-restore.ts)): every order that was booked since has to be in the
list of the database of before, nothing may be booked before an operator has opened the area, the shop sends once more what the copy does not know, and nothing is paid twice.

It needs Docker on Linux, because its database with a standby, its object store, its handbook and its boxes are containers of its own. The images
of the box and of the last version are built when they are not there. `AGENTS_LOAD_DATABASE_URL` is not needed.

| Setting | What it says |
|---|---|
| `AGENTS_LOAD_BREAKS` | other breaks: `none`, or some of `program`, `stands-still`, `changeover`, `database`, `objects`, `index`, `boxes`, `model`, `model-silent`, `studio`, `stopped` and `clock`, two at once with a plus sign, as `program,changeover+model`. Also `update`, `back` and `new-parts`, in this order; without them it runs on the new version from the start |
| `AGENTS_LOAD_BACK_MINUTES` | how many minutes before the end the copy is made (30, and a quarter of a shorter run). `0`: the database does not go back |
| `AGENTS_LOAD_PARTS` | how many parts the handbook has (a million at scale 1). A million take about four minutes to write on a machine with nothing else to do |
| `AGENTS_LOAD_FILE_MB` | how large each file is (50, which every area takes; up to 100, which the settings of the area then allow). Over 50 only without an update: the last version does not know the setting |
| `AGENTS_LOAD_WAITING` | how many approvals wait all day (5,000 at scale 1) |
| `AGENTS_LOAD_LIBRARIES` | the languages of the customers' programs: some of `typescript`, `python`, `java` and `csharp`, and `grpc` for the one without a library, or `none`. Without a word, all for which the machine has the tools: Node with npm, Python with uv, a JDK with Maven, .NET |
| `AGENTS_LOAD_KEEP_BASE` | `1`: the container of the handbook stays for the next run. Take it away with `docker rm -f -v agents-handbook-<parts>`. Not for two runs at the same time |

```bash
AGENTS_LOAD_KEEP_BASE=1 bun run load:run --scenario A8 --env local --scale 0.25 --duration 2h
```

`agents/monday.integration.ts` is the same small, with each kind of break once and the way back to a copy, without the update.
Its databases have small disks of their own in the memory of the machine, so there a disk is also 95 percent full, and then full until somebody makes room.

### The cases of a package, many at once

`agents/as-tested.integration.ts` runs each test of the example `refund` alone, and then eight copies of each at the same
time: three real programs on one database, one made-up finance system that loses answers, is late, fails and takes no
more calls, and a program that is killed in the middle. Every copy has to end as the test alone did: the same steps, the
same rows of the rules, the same questions to people, the same words to the customer and the same books. Then eight more
of each run while the finance system takes only 60 calls in five seconds and sends the others away. It takes two minutes
with `bun run test:platform infra/load/agents/as-tested`; `COPIES=40` runs more of them. One test is left out: it waits
two days for an answer that nobody gives, and here the clock is the real one.

`agents/templates-as-tested.integration.ts` does the first half with the five templates, three copies of each test.
`agents/as-tested.ts` is what both share: another package needs its files and what goes wrong.

### Two years in a minute

`agents/two-years.integration.ts` puts the clock of two real programs and of their database forward, from one last day to
the next: who answers for the agents, two access keys, the business map, an approved document and the release key. Each
time it reads what the operators and the owner are told, does just that, and lets a case at each of 15 places go on. No
case may fail, also none that was open in the night in which the business map of its version ended, and everything is told
in time and once. `movesClock` and `forward(days)` of the [installation](agents/installation.ts) are there for other tests
too: a wait of a minute or longer lasts by this clock, a shorter one as long as it says.

### The Agent Runtime when things go wrong

```bash
bun run load:faults --actions 300                                    # small, about a minute
bun run load:faults --actions 11600 --stops 50 --database-stops 12 --system-stops 6 --keep \
  --restart 'pg_ctl -D <folder> -m immediate restart'                # large, about 15 minutes
bun run load:faults --actions 600 --off check                        # without a protection: key, check, reservation or hiding
bun run load:faults --actions 300 --through door                     # the orders come through the open door, from agents of another kit
```

It uses the same installation and the same `AGENTS_LOAD_DATABASE_URL`, and asks another question than A1 to A6: not how
fast, but whether an action was done twice, lost or done over a limit without a word. What goes wrong, and at which call,
comes from `--seed`: the same number gives the same faults. Without `--restart`, the way to the database is cut and the
database itself goes on. The run ends with 1 when it finds a mistake that nobody was told of, and with one protection
taken away it has to. A mistake is also when money went to another account, or when an account that the area hides can be
read anywhere at the end (`agents/faults/readable.ts`). Give it a PostgreSQL of its own: `--restart` takes all other work on it down too.

`--trouble '<command>'` stands in place of the outages: the way to the database stays open, and the command makes PostgreSQL
itself refuse and then lets it work again. A script that fills its disk, waits 30 seconds and makes room is one.

With `--through door` the agents are programs outside the Runtime (`agents/faults/outside.ts`): they call the actions
through the open door with one access key, name their case in a header, and send the same call again when no answer
comes ([what such a run found](../../docs/agents/open-door.md#on-a-bad-day)).

`--keep` writes `agents/faults/results/<yyyy-mm-dd>-<actions>-seed-<seed>.json` with the numbers, the options, the commit
and the machine. What the numbers mean is in [docs/agents/gateway.md](../../docs/agents/gateway.md#when-things-go-wrong).

That run knows one kind of work, an order. **Every kind of work** has a run of its own:

```bash
bun run load:bad-day --groups 2                                      # small, 32 cases, 3 to 5 minutes
bun run load:bad-day --groups 5 --seed 3 --pace 2000                 # 80 cases, something goes wrong every 2 seconds
```

A case stands at each of 16 places at which one can wait: a time, an event, a form, one person, two people, another run, an
item of a list, an agent, a worker and so on ([the package](../agent-runtime/every-kind/package.ts)). Meanwhile programs are
killed, stand still for up to 25 seconds, or are replaced as in an update, the database goes away for up to 6 seconds, and
the business system refuses, says nothing about what it did, breaks off, or is slow. People press again when no answer comes,
and an operator lets go again what failed. At the end each case has to be as on a good day, with each payment made once, and
every page has to open. It prints what is not, why runs failed on the way, and ends with 1 when something is wrong
(`agents/faults/bad-day.ts`; the small one is part of `bun run test:platform infra/load/agents/faults`).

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
so local runners become ready and L2 and L3 run on `main`. The Docker provider keeps the bootstrap folder for the
container's life and only empties it at `onRunning` (reported on #474: bubblewrap cannot hide a mount point whose
folder is gone, so commands inside a runner's sandbox failed). If L3's scripted `bash` steps show as tool errors
(`runners.tool_errors`), look there first; the turns still complete.

**Room for the runners.** Each organisation runs at most `PLATFORM_DEFAULT_MAX_RUNNING` (3) workspaces. A run counts
what each one already runs besides its `load-<n>` workspaces, stops load workspaces it does not need, and stops with
"N runners do not fit" when the others leave too little room (OPS-12's `isolation-*` workspaces, for one).

**Between runs.** platform-api runs with `bun --watch` locally, so changing one of its files restarts it and drops
every gateway connection (L2 then reports them as unexpected disconnects). A dead instance's connections still count
toward PLT-08's limits for 25 s, so a run started within that time is refused 429 `too_many_connections`: wait
25 s, or clear the registry as [runner-gateway.md](../../docs/cloud/runner-gateway.md) says.

## The scenarios

| ID | Load (beta scale) | Local (0.05) | Passes when |
|---|---|---|---|
| L1 API | 200 requests/s: 70% lists, 20% details, 10% writes | 10 requests/s from 5 people | p95 ≤ 300 ms, p99 ≤ 1 s, errors other than 429 < 0.1%, 429 < 1%, API CPU < 70% (staging) |
| L2 Gateway | 2,000 WebSockets to 100 runners from 200 people, 1 RPC/s each | 100 to 5 runners from 10 people | round trip p95 ≤ 50 ms, no unexpected disconnect, RPC errors < 0.1%, added latency p95 ≤ 50 ms (staging) |
| L3 Runners | 100 runners, a scripted turn every 30 s | 5 runners | task start p95 ≤ 5 s, no runner killed for memory, no lost turn |
| L4 Wake storm | 100 stopped workspaces woken within 60 s; then the cap lowered to admit half | 5 woken within 3 s; cap admits 2 | wake p50 ≤ 20 s, p95 ≤ 45 s, every wake connects, refusals at the cap `capacity_full` in < 1 s |
| L9 Events, mail and files | 50 runners × 2 events/s; 20 uploads/s of 1 MB | 3 runners; 1 upload/s | events accepted p95 ≤ 200 ms, notification on the person's stream p95 ≤ 5 s, none missing, oldest email in the outbox ≤ 2 min, upload ready p95 ≤ 5 s, none failed, storage use equal to its objects |
| L8 Failure | L1's rate and 1,600 tabs; one API instance killed, then one runner host with a thread turn on each runner | 10 requests/s, 80 tabs on 5 runners | API errors back to normal ≤ 30 s and tabs reconnected ≤ 30 s after the API kill; no turn lost on the killed host |
| L5 Soak | 30% of L1, L2 and L3 together for 24 h | 30 min: 3 requests/s, 30 tabs, 2 runners | after the warm-up no service's memory grows > 10%, no SLO alert fires, no runner leaks, none still running 2 min after the stop |
| L6 Co-editing | 200 documents with 10 editors and 5 with 25, 1 edit/s each | 10 documents of 10 and 1 of 25 (125 editors) | edit propagation p95 ≤ 500 ms, every client's final document equal to the server's |
| L7 MCP | 100 clients, 2 requests/s each (list, get, update status of work items) | 5 clients | p95 ≤ 300 ms, errors < 0.1% |
| GA | five times L1, L2, L3 and L6 together, 50 editors a document | `--scale 0.01`: 10 requests/s, 100 WebSockets, 5 runners, 2 documents of 50 | API p95 ≤ 300 ms, p99 ≤ 1 s, round trip p95 ≤ 50 ms, task start p95 ≤ 3 s, propagation p95 ≤ 300 ms (OPS-04's GA targets), no unexpected disconnect, lost turn or diverged client, the driver's loop lag p95 ≤ 50 ms |
| A1 Agent Runtime, a day | 10,000 cases of 8 steps: 3 calls of a model, 2 reads, 1 action; 10% wait for a person, 5% are given twice. Then the rate rises until it is too much | 500 cases | no payment lost, doubled or sent twice, no case left open, the gateway adds ≤ 100 ms p95, at least 10,000 cases in an hour under that limit |
| A2 Agent Runtime, a week | 120 cases an hour, by hand with `--duration 168h`; `--scale 168 --duration 1h` sends the cases of the week within an hour | 30 min | memory at the end ≤ 10% above memory after the first hour, no connection and no open file left behind |
| A3 Agent Runtime, a rush | 5,000 runs start in a minute, and the model answers one call in five with 429 | 250 runs | every case is paid once, all are done within 15 min, a program says that it is alive within 2 s |
| A4 Agent Runtime, waiting | 100,000 cases wait for a person, and others go on beside them | 5,000 cases | the gateway adds ≤ 100 ms p95, beside them and after a new start, and ≤ 1.5 times what it adds without them, also from ten seconds after a new start on; none of them in memory, and ≤ 100 MiB more memory; the inbox and a yes ≤ 1 s, a program that starts again is ready within 60 s |
| A5 Agent Runtime, a slow system | the archive needs 25 s, and 10 cases a second ask it; 5 refunds a second go on beside them | the same | a refund takes at most 1.2 times as long as before |
| A6 Agent Runtime, a moved database | the database moves to a second, smaller server while cases are open | the same | every case goes on, and the gateway adds ≤ 100 ms p95 there |
| A7 Agent Runtime, everything at once | 200 people talk with an agent, a shop sends 50 events a second, 20 programs are at work in sealed boxes, 10 reports are written, and a refund a second goes on beside them, for 5 minutes. Meanwhile somebody opens one page of the Console after the other | `--scale 0.1` | 95 of 100 answers of the Console are there within a second; no event, answer, sum, report or payment is lost or there twice |
| S1 Specs, a very large product | 40 people work in a product with 1,000 features, 1,000 designs, 1,000 files and 5,000 items, beside 3 people of another organisation and three long runs that write 160 pages; then the API, the worker and the database are taken away, by hand for an hour with `--duration 1h` | `--scale 1`, 3 min | each page is there within a second for 95 of 100, errors < 0.1%, memory at the end < 5% above a sixth of the time, nothing that was written is lost or there twice, nobody of another organisation gets anything |
| C1 Cowork, many at once | 2,000 people have the app open, 400 threads are at work, alarms send 50 messages a second to the addresses of tasks, 200 pull requests an hour get a review, 100 apps are shared and 1,000 programs wait for a change of their thread; one organisation of ten makes nine tenths of it. Then ten things break, alone and together, and at the end the load rises until something gives way | `--scale 0.02 --duration 1m`: 40 people, 10 threads, 2 messages a second | without trouble under 0.1% of the requests fail and an answer takes p95 ≤ 1 s, also for the organisations beside the large one; after each trouble the platform and the workspaces say the same within 5 min; nothing lost, doubled or stuck; no word of another organisation in any answer |
| M1 Company map, many at once | 50 people ask over the five systems of the made-up company with 60,000 orders, 200 kept answers fall due in the same minute, 5 drafts of the map are worked on, 10 programs ask for numbers. Then 17 things break, alone and two at a time, and 300 single questions are broken at a moment of chance. At the end the platform is made anew out of its backup | `--scale 0.1 --duration 2m`: 6 people, 12 kept answers. `COMPANY_MAP_SIZE=full` for 1,200,000 orders | a question over two systems takes p95 ≤ 3 s beyond the time of the systems; every answer is the known one, also while something is broken, and there is no half one; 30 s after a trouble it works again; nothing is lost, done twice or left behind, no row of a system stays, and memory grows by < 10% |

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
- **L4** stops the load workspaces, then opens each one's gateway connection at its own moment of the wake window, as
  a person opening a stopped workspace does. The gateway closes 4101 `workspace_starting` after 5 s while the wake
  goes on, and the driver opens again a second later; a runner that has just started may also miss the gateway's
  handshake (4103 `runner_disconnected`), and the driver opens again at once, as the web app does. Both are counted
  (`wake.reconnects_*`). Then it stops them again, lowers the cap on running runners to what the rest of the
  environment holds plus half of them (`driver/control.ts`: locally a restart of platform-api under cloud:dev's
  supervisor with `PLATFORM_MAX_RUNNING_RUNNERS`; in staging `kubectl set env` on the deployment), opens all of them
  at once, and times the refusals (4102 `workspace_capacity`). The cap is put back whatever happens. Locally this
  needs Linux (the service's environment comes from `/proc`).
- **L8** runs L1's request rate and browser tabs (`driver/tab.ts`: each reopens after a close as the web app does,
  every second at the longest) on the load runners, then kills platform-api (`driver/control.ts`: locally SIGKILL to
  its process group and a start, as an orchestrator restarts a dead container). Recovery is from the kill to the end of
  the last failed request, reconnect the slowest tab's close to its next working connection. Then every load runner
  gets a thread with a turn running (the scenario's own fake model starts it from the project chat and holds the
  turn) and the runner host goes (`docker kill` of the load runners); RUN-08 must resume every thread and each must
  report finished. The host's tabs are timed too but not held to 30 s: a runner replacing a dead one waits for the dead
  one's volume lease to go stale (RUN-04, 90 s), so they come back after about 80 s. Locally the run needs Linux.
- **L9** gives each running load workspace's runner instance a session credential of its own for the run (a
  `runner_credentials` row written with the stack's administrator URL, revoked at the end; the token stays in
  memory) and sends runner events one call each, as the runner's outbox does, to the internal listener: turn usage,
  thread notices and `thread.needs_you` (in-app and email). Each workspace owner's notification stream is open, and a
  notification is timed from its event's call to its arrival there. Meanwhile the owners upload 1 MB work item
  attachments (project `LOADF`, work items made per run): signed PUT, `objects.complete`, then the object read until
  `ready`. Afterwards `storage.usage` must equal the sum of the counted objects, before and after the run's
  attachments and work items are deleted. In staging the internal listener is not public, so L9 runs from inside the
  cluster (#580 A).
- **L5** runs L1's mix at 30% of its rate, 30% of L2's tabs (each reopening as the web app does) and 30% of L3's
  runners with a turn every 30 s, together. The first hour (a quarter of a shorter run) is warm-up; each service's
  memory is averaged over a window just after it and over the run's last window (2 minutes locally, 10 in staging),
  platform-api's from the store and each load runner's from `docker stats`. Locally the SLO alerts are OPS-04's own
  rules evaluated by a ruler the run starts (`driver/ruler.ts`: the alert drill's pinned Prometheus image, every PromQL
  rule the deploy loads, scraping platform-api's internal `/metrics` with the metrics token from a file of mode 0600);
  an alerting rule with an `slo` label that fired at any point after the warm-up fails the run. At the end the run
  closes every tab, stops its workspaces and checks 2 minutes later that none of the load runners still runs.
- **L6** opens each editor as the web app does: `@nexgile/spec-editor`'s own collaboration provider on a socket with
  the person's cookie and the web origin, a new single-use ticket per connection (`driver/coediting.ts`). Every editor
  owns one line of its document (project `LOADC`, a spec per document made per run) and rewrites it once a second, so
  the document keeps its size. An edit is timed from the moment it is made to the moment the last other editor of the
  document holds it; one that has not reached them all 15 s after the load is lost, and the percentiles are then not
  measured. At the end a fresh client per document syncs the server's copy, and every editor's Markdown and state
  vector must hash like it; the stored Markdown (SPC-02's materializer) is compared too. People hold at most 10
  sockets each (SPC-02 allows 20 per person and instance), never two in one document.
- **GA** runs L1, L2, L3 and co-editing with documents of 50 editors together, each part in a process of its own
  (`driver/part.ts`), as staging's parts run on generators of their own, and the documents spread over several
  processes (one a document, up to the machine's CPUs less two; `NEXGILE_LOAD_COEDIT_PROCESSES` sets it). A document
  of 50 editors costs the driver about 0.3 cores, since each edit reaches 49 other clients: in one process with the
  other parts, a local run at 0.01 lagged the driver's event loop by 1.1 s and timed API requests the server answered
  in 89 ms at 1.2 s. The run fails when a co-editing process's loop lag p95 passes 50 ms, as its times are then the
  driver's. L3 drives each runner over a gateway connection of its own, so L2 opens one fewer to each runner (PLT-08
  allows 20 a workspace): at full GA, 9,500 of L2's and 500 of L3's make the 10,000 WebSockets. GA at `--scale 0.2`
  needs staging's generators (#580 A); its 42 documents need about 13 cores of them for co-editing alone.
- **L7** gives each client a load person, a personal API token of its own for the run (`specs:read`, `specs:write`,
  revoked at the end; it stays in memory) and 4 work items assigned to that person in project `LOADM`. It calls
  `/mcp` as a stateless MCP client (`driver/mcp.ts`: `initialize`, then `tools/call`) in a fixed mix: lists, reads
  and one status change in five, flipping between in progress and in review. HND-01's limits are far under L7's rate
  (600 tool calls and 60 changes an hour per token, 1,200 requests an hour per person, 600 a minute per address, against
  7,200 an hour per client): the run refuses to start where they would be measured instead of the endpoint. Locally
  `PLATFORM_RATE_LIMIT_FACTOR` (100) lifts them; staging needs the `MCP_*` settings raised for the run and the
  generators spread over 20 addresses or more (#580 A).
- **C1** starts all that it needs by itself (`cowork/`), so it wants no running stack, only Docker on Linux: a database of its own whose disk lies in
  memory, platform-api as three programs (two that answer, one that does the jobs), a store for files, the fake GitHub, a Prometheus with our own
  alarm rules, and one program that plays the workspaces (`cowork/runner.ts`: it registers, gives signs of life, takes messages, runs threads and
  answers reviews as a runner does, without a container and without a model). Three more workspaces are real (`cowork/real.ts`): containers of the runner
  image of this machine (`bun run runner:image`; without it the walk says so and has none), with the size of a small workspace and a made-up model, in an
  organisation of their own. At full size it wants about 14 GB of memory, and five minutes until it begins: it keeps to the limits for addresses and reviews too.
  Bun lets 256 requests go at once unless told otherwise, and the open streams alone are more:
  `BUN_CONFIG_MAX_HTTP_REQUESTS=16384 bun infra/load/run.ts --scenario C1 --env local --scale 1 --duration 30m`.
  After the quiet time and after each trouble (`cowork/troubles.ts`) it compares what the made-up outside knows with what the platform and the
  workspaces hold (`cowork/compare.ts`): every message that was taken, every thread, review, file and job, once and in the same state.
  `COWORK_TROUBLES='clock;api,git'` picks troubles (`none`: only the quiet time), `COWORK_STEPS='threads:2,4;all:2'` by what each part of the load is raised at the end, and `COWORK_LOGS` names a
  folder for the logs of all programs. Beside the result lies a page with everything it found (`cowork/page.ts`). A small walk is part of the platform's
  integration tests (`cowork/walk.integration.ts`). What it found and what gives way first: [limits under load](../../docs/cloud/limits-under-load.md).
- **M1** starts all that it needs by itself too (`company-map/`), and needs Docker on Linux: the database of the platform in a container whose disk lies in memory, the five systems of
  Lumina Lamps in another one, each behind a door that can shut, sleep, be slow or cut a line (`company-map/doors.ts`), platform-api as three programs, and a made-up model that turns each
  known question into the same steps. The people have three kinds of rights. Before it begins it asks every question once for each kind and holds the answer against the truth of the
  company; from then on an answer that is another one is a mistake. It wants about 8 GB of memory, and some minutes until it begins. With `COMPANY_MAP_SIZE=full`
  the ERP has 1,200,000 orders with 5,000,000 lines. One question then keeps one of its processors busy for ten seconds and longer, so a machine with four processors shows that the answers are
  right, and not how long 50 people wait.
  After the quiet time and after each trouble (`company-map/troubles.ts`) it waits for the first right answers and looks for what is not as it should be (`company-map/compare.ts`): questions
  that are said to run and that nobody works on, kept answers that were lost or said twice, entries that are missing in the audit log, statements that still run in a system, closed
  processes without their program. At the end it searches the database, the logs, `/tmp` and core files for values that stand only in the systems, and restores a dump of the
  database into a new one (`company-map/restore.ts`).
  `bun infra/load/run.ts --scenario M1 --env local --scale 1 --duration 30m`. `COMPANY_MAP_TROUBLES='away;slow,database'` picks troubles (`none`: only the quiet time),
  `COMPANY_MAP_BREAKS=300` says how many single questions are broken, `COMPANY_MAP_SEED=7` makes a company with other names and amounts, and `COMPANY_MAP_OTHER_VERSION` names the folder of another checkout, mostly an older one: the trouble `update` then goes
  back to programs of that version, one after the other, and from there to the ones of this version again. What the other version says by itself counts as right as long as one of its programs is there.
  A small walk is part of the platform's integration tests (`company-map/walk.integration.ts`).
  What a machine carries: [sizing](../../docs/agents/sizing.md#the-company-map).
- **The machine of a customer's own Runtime** for the same questions: `infra/load/company-map/runtime.ts` starts the real Runtime with the five systems of the made-up company, and people who ask its
  agent. It says how long they wait and what the program and its closed processes take; [sizing.md](../../docs/agents/sizing.md#the-company-map) has the numbers. It needs a PostgreSQL in `TEST_DATABASE_URL`:
  `COMPANY_MAP_PROCESSORS=0-1 bun infra/load/company-map/runtime.ts --people=10,50 --seconds=120 --size=full --out=runtime.json`.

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

## Server metrics and dashboard marks

A run reads its server-side metrics from OPS-04's store for its own window (`driver/store.ts`): locally the `otel`
profile's Prometheus through Grafana's data source proxy, in staging Grafana Cloud with OPS-04's settings
(`NEXGILE_OBS_MIMIR_URL`, `NEXGILE_OBS_MIMIR_USER`, `NEXGILE_OBS_TOKEN`). It waits for the last scrape first (15 s
locally, 45 s in staging, `NEXGILE_LOAD_SETTLE_SECONDS`).

| Scenario | Read from the store |
|---|---|
| L1 | the busiest API instance's CPU as a share of its vCPUs (`process_cpu_seconds_total`; the threshold), and, recorded, the API's own p95, its largest memory and the database's connections |
| L2 | the gateway's added latency p95 (`gateway_relay_latency_seconds`; the threshold), memory per open connection (the API's resident memory with every connection open less before the first), connections held |
| L3 | runners running at the most, the gateway's task start p95; locally also each runner container's memory and CPU from `docker stats` (`driver/containers.ts`) |
| L5 | platform-api's memory over the two windows (`process_resident_memory_bytes`; the growth threshold with each runner's from `docker stats`), and locally the ruler's `ALERTS` |
| L6 | the server's propagation p95 (`specs_collab_propagation_seconds`), apply and store p95, refused updates, store failures, sockets held, the API's CPU and memory |
| L7 | the server's tool call p95 (`mcp_tool_duration_ms`), tool calls and those that failed (`mcp_tool_calls_total`), the API's CPU and memory |

A metric the store cannot give (no series, a failed query, no store) is recorded under `notCollected` with why, never as
zero. After the check the run adds one Grafana annotation from its start to its end, tagged `load`, its scenario and
its environment; every OPS-04 dashboard shows the `load` tag ("Load tests"). A missing annotation never fails a run.

## Result files

A result names the release it ran against (`release.sha`) and the run that produced it (`run.link`: the workflow run,
or the run's log as a `file://` URL); `check.ts` refuses a file without either, and recomputes every threshold from
the file's metrics, so a number cannot be typed in by hand. A local result also names the machine it ran on
(`environment.machine`: CPUs, memory, OS, Docker), since numbers from one machine set no capacity.

Results worth keeping are committed in `results/` with the log that produced them:

```bash
bun infra/load/keep.ts infra/load/results/local/<file>.json [--label <word>]
```

It writes `results/<yyyy-mm-dd>-<scenario>-<env>[-<label>].json` and `.log` and points `run.link` at the committed log
on GitHub (the machine's own link stays as `run.localLink`). `__tests__/results.test.ts` checks every committed file:
its SHA and link, the log it links, and that the log is the same run's.

## Regressions

`check.ts --baseline <earlier result or folder>` also compares each p95 threshold metric with the median of the last
four earlier runs of the same scenario and environment (step 7): more than 20 percent worse, and at least 5 ms worse
(Proposed, so a 1 ms p95 becoming 1.3 ms is not a ticket), exits 1 with both values printed, even when the absolute
budget still holds. A metric named `*_per_hour` is worse when it falls: 20 percent fewer is a regression. A 100 ms sleep in a handler L1 calls passes L1's 300 ms budget but fails this.

```bash
bun run load:check infra/load/results/local/<new>.json --baseline infra/load/results/local/
```

`weekly.ts` is step 7's regression: L1 and L2 at 20 percent of the beta load (`--scale`), each written to `--history`
and checked against its budget and the last four runs there. A regression, or a missed threshold, writes the ticket's
Markdown (what regressed, the new result file and the earlier ones) to `--ticket` and exits 1; an environment that
cannot run the scenarios yet (staging before #580 A) exits 3 with nothing compared.

```bash
bun run load:weekly --env local --scale 0.05 --history /tmp/load-weekly --ticket /tmp/load-weekly/ticket.md
```

`--scenarios A1 --env local` does the same for the Agent Runtime, which needs only a PostgreSQL:

```bash
bun run load:weekly --env local --scenarios A1 --scale 0.2 --duration 3m --history /tmp/load-weekly --ticket /tmp/load-weekly/ticket.md
```

`.github/workflows/load-weekly.yml` runs it every Monday at 05:17 UTC against staging, keeps each run's results as the
artifact `load-weekly-results` for the next four runs, and opens an issue with the ticket when it exits 1. Until
staging has #580 A's items, it notes that in its summary and passes. Its second job runs A1 on the runner itself, with a
PostgreSQL beside it, and compares with its own artifacts, `load-weekly-agents-results`.

## Writing a scenario

A scenario (`scenarios/<ID>-<name>.ts`) exports a `Scenario`: its plan at a scale and a `run` that answers the planned
load, the limits in force and the measured metrics, named as in `budgets.json`. Register it in `run.ts`'s
`SCENARIO_RUNNERS`, add its thresholds to `budgets.json`, and test its plan in `__tests__/driver.test.ts`.

## What waits for staging

The owner moved these to #580 (sections A and D); everything else runs on the local stack:

- **A.** The load people `load-0001` … `load-0200` (to `load-1000` for GA) on the account server's staging client, with
  their password in the staging secret manager as `NEXGILE_LOAD_USER_PASSWORD`, and staging sign-in through OPS-03's
  `signIn`; the load generators (a `load-generators` module whose egress to the staging edge needs a vulnerability
  management exception, AWS-0104); the fake model in OPS-03's staging deploy; for L7, HND-01's `MCP_*` limits raised for
  the run and the generators spread over 20 addresses or more; for L9, a runner inside the cluster; for L3 at beta
  scale (100 runners), staging's `max_hosts` raised to 15 for the run; GA at `--scale 0.2`, whose 42 co-editing
  documents need about 13 cores of generators; and the weekly workflow `.github/workflows/load-weekly.yml` running
  twice against staging.
- **D.** The monthly load-testing budget, read access to the billing export, and the daily cost series
  (`nexgile_environment_cost_daily_usd`) that `EnvironmentCostAnomaly` reads; then `cost.ts`'s list prices are replaced
  by the export's figures, and Aryan accepts the figures or the targets.

`run.ts --env staging` says which of these it is missing and sends nothing.
