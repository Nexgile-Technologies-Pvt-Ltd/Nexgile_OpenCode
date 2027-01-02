# Workspaces and runners

A **workspace** is a person's cloud development environment: one or more repositories of the organisation, a volume
that keeps everything between starts, and, while it runs, a **runner** (the cloud runner of RUN-01 in RUN-02's image)
that the browser reaches through the gateway. platform-api owns the workspace's life: it creates the volume, starts and
stops runners through a **provider**, restarts crashed ones, stops idle ones and cleans up what is left over.

The code is `apps/platform-api/src/modules/runners/` (PLT-07). Later issues build on it: PLT-15 registers runners and
their heartbeats, PLT-08's gateway calls `ensureRunning` and reports open connections, RUN-09 fills the security
profile and the egress gateway, PLT-11's plans set the limits ([usage-and-quotas.md](usage-and-quotas.md)), OPS-11 adds the production provider,
SAG-01 creates agent workspaces, and WEB-04, WEB-05 and WEB-07 build the pages on the routes below.

- [States and transitions](#states-and-transitions)
- [Who may connect, and why](#who-may-connect-and-why)
- [Resource classes and limits](#resource-classes-and-limits)
- [Idle stop and scheduled wakes](#idle-stop-and-scheduled-wakes)
- [ensureRunning](#ensurerunning)
- [The runner image](#the-runner-image)
- [Providers](#providers)
- [The Docker provider (development)](#the-docker-provider-development)
- [Orphans and left-over resources](#orphans-and-left-over-resources)
- [Jobs, logs, metrics and audit events](#jobs-logs-metrics-and-audit-events)
- [Runbook](#runbook)
- [Decisions](#decisions)

## States and transitions

The API only sets `desired_state` (`running`, `stopped` or `deleted`). The reconciler (`reconciler.ts`) moves `state`
towards it, one step at a time, each under the workspace's advisory lock, so two platform-api instances never act on
one workspace at once. Every transition writes a `workspace_events` row, logs `workspace_state_changed` and sends a
`workspace_state` notification (`pg_notify`, delivered on commit).

```mermaid
stateDiagram-v2
    [*] --> pending: create
    pending --> provisioning: desired running
    pending --> stopped: desired stopped
    provisioning --> starting: volume and workspace key ready
    starting --> running: every readiness check passed
    starting --> failed: start_timeout or provider_error
    starting --> stopping: desired stopped
    running --> stopping: desired stopped (api_stop, idle, repository_removed, owner_left, suspended)
    running --> starting: crash_restart
    starting --> starting: crash_restart (the machine of a thread)
    running --> failed: crash_loop
    note left of failed: on a customer's machine also machine_away, machine_removed
    stopping --> stopped: runner stopped (volume kept)
    stopped --> starting: wake (api_start, connect, scheduled, github_event, gitlab_event, azure_devops_event, platform_call)
    failed --> starting: Start pressed, or a platform_call for a project agent's workspace (restart_count reset)
    deleting --> deleted: runner removed; volume kept for WORKSPACE_VOLUME_RETENTION_DAYS
    deleted --> [*]
    note right of deleting: any state but deleted goes to deleting when desired is deleted
```

| State | What it means |
| --- | --- |
| `pending` | Created, nothing exists at the provider yet |
| `provisioning` | The volume is being made (`ensureVolume`) and PLT-09's workspace key created on the first start |
| `starting` | A new `runner_instances` row and bootstrap token; `create` and `start` (or `wake`) called; waiting for the readiness checks (`RunnerReadinessCheck`: `health`, the health URL answers 200, and `registered`, the runner spent its bootstrap token in a successful `register`, [runner-control-channel.md](runner-control-channel.md); providers whose runners do not register, such as `FakeRunnerProvider` by default, pass `registered` at once) |
| `running` | Ready. Every pass checks the provider's status; a runner that is not running is a crash |
| `stopping` | `stop` with `RUNNER_STOP_GRACE_SECONDS`, so RUN-01 can flush and RUN-08 save its tasks. A runner that has not stopped after 5 minutes is removed (`runner_stop_forced`) |
| `stopped` | No runner (or a stopped one kept for its wake); the volume is kept |
| `failed` | Gave up: `start_timeout`, `provider_error` or `crash_loop`; on a machine of the organisation also `machine_away` and `machine_removed` ([own-machines.md](own-machines.md)). `desired_state` becomes `stopped`, so a connection does not wake it; the owner presses Start. A project agent's workspace, which is on nobody's screen, starts again with the next question or job, from one minute after it failed |
| `deleting`, `deleted` | The runner is removed at once; the volume, the workspace's secrets and its keys after `WORKSPACE_VOLUME_RETENTION_DAYS` (default 7) by `runner.volume_delete` |

**Crashes.** A `running` runner whose provider status is not `running` is restarted as a new runner instance
(`crash_restart`) up to `RUNNER_MAX_RESTARTS` times in 10 minutes; the next crash ends `failed` with `crash_loop`
(audited `runner.failed`). So is one that was killed while it started, or that found the platform away; one that ended by itself
for another reason waits for `RUNNER_START_TIMEOUT_SECONDS`. After any other start, such as the owner's press on Start, the count begins anew. A crashed
runner may leave its volume lease behind (`kill -9`, out of memory, a lost node). Its replacement is told which runners
have ended (`NEXGILE_RUNNER_ENDED_IDS`) and takes their lease over at once; another runner's lease it takes over only
when that is 90 s old (RUN-04), so a crash restart has 90 s more than `RUNNER_START_TIMEOUT_SECONDS` before it ends
`start_timeout`.
A runner whose last heartbeat is older than
90 s has an unknown busy state (`runnerBusy` null): it keeps running, and the provider's status decides whether it
crashed. Every stop, delete and crash revokes the instance's runner tokens, so a token of the old instance answers
401 `instance_stopped` once the workspace runs as a new one.

**Provider errors.** A provider call that throws leaves the state as it is, logs `runner_provider_error` and is tried
again after 15 s, 30 s, 60 s, then every 5 minutes (the backoff is stored on the row, so every instance honours it).
`provisioning` and `starting` end `failed` with `provider_error` once `RUNNER_START_TIMEOUT_SECONDS` passed without
progress. A platform-api restart in the middle of a transition loses nothing: the next pass reads the row and the
provider's `listManaged()`, adopts a runner the provider already has for the instance, and never calls `create` for an
instance that already has a provider ref.

## Who may connect, and why

**D11 is still open; these are the rules of PLT-07 step 1 until it is decided.** The engine in a runner is single-user:
one config folder and one set of AI connections per process. Everyone connected to a runner acts with the same
credentials and sees the same chats. So:

- A workspace has one **owner**, its creator. Only the owner holds `workspace.secret.manage` and changes the access
  list.
- The owner may add organisation members as **`editor`** (does everything the owner can in the sessions, with the
  owner's AI connections; WEB-04 warns about that) or **`viewer`** (read-only; RUN-10's channel table decides which
  calls a viewer may make, and PLT-08 enforces it). A member whose organisation role is `viewer` is a workspace
  `viewer` at most (`effectiveRole` in `access.ts`).
- Inside the workspace the app offers only what the role may do: a viewer finds no menu, button or empty page that asks
  them to change something, and the controls of the workspace's settings are off. They read every chat and may take it
  along, as Markdown, as HTML or as the path of its folder (`sessions:getCopy`). A new control asks `useRoleAllows` with
  the channel that it calls (`packages/app-ui/src/renderer/host`); `apps/web/e2e/looks-only-in-a-workspace.e2e.ts`
  looks through the pages as an owner and as a viewer.
- The owner, editors and viewers get `workspace.connect`. The gateway puts the person's workspace role in the runner
  access token (`role` claim).
- Organisation owners and admins get `workspace.manage` (see, stop, delete, transfer) but never `workspace.connect`
  unless the owner adds them: they cannot open sessions they were not given.
- When the owner leaves the organisation, the workspace stops (`owner_left`) and an admin transfers it to one of its
  editors or an organisation editor (`POST …/transfer`), or passes it on with everything else that person looked after
  ([../specs/handover.md](../specs/handover.md)). Somebody who left and comes back gets it in the same way: until an
  admin transfers it to them, it stays a workspace whose owner left, and neither a task nor an open page wakes it.
- **Agent workspaces** (`kind = 'specs_agent'`, created by SAG-01 through `createAgentWorkspace`) give nobody
  `workspace.connect`, not even their owner: platform services reach them through PLT-15's `callRunner` only. They
  have no access list, idle-stop like any workspace, count toward the limit, and appear in the list only for
  organisation owners and admins who ask for `?kind=specs_agent`. They follow their spec project's connected
  repositories (at most 5): before a job or a chat turn, SAG-01 gives the workspace the project's repositories when
  they changed (`setAgentWorkspaceRepositories`, audited `workspace.repositories_changed`). The runner keeps running
  and takes the new list at its next heartbeat (`repositoriesVersion`), or at once when a job's checkout names a
  repository it does not have yet. While the project is archived the workspace stays, so a restore finds it. Once the project
  is gone for good, or can no longer be restored, the daily job `specs.purge` asks for the workspace's deletion
  (`retireWorkspacesOfGoneProjects`, audited `workspace.deleted`, reason `project_gone`): its machine and its volume go.
- **The workspace of Studio's assistant** (`kind = 'studio_agent'`, made by `createStudioWorkspace` with the first message
  to the assistant) follows the same rules, but an organisation has one, without a spec project and without a repository.
  An owner of the organisation owns it, and another owner gets it when that person leaves. Its runner registers as a
  `specs_agent`, so a runner image needs no change for it. Owners and admins list it with `?kind=studio_agent`.

## Resource classes and limits

| Class | CPUs | Memory | Disk (volume) | Processes |
| --- | --- | --- | --- | --- |
| `small` (default) | 1 | 2 GiB | 10 GiB | 1024 |
| `medium` | 2 | 4 GiB | 20 GiB | 2048 |
| `large` | 4 | 8 GiB | 40 GiB | 4096 |
| `gpu` | 4 | 12 GiB | 80 GiB | 4096, and one graphics card |

**`gpu`** (MCH-10) is there only where there are cards, and `GET /api/v1/orgs/{orgId}/workspace-places?size=gpu` names their kind and memory for each place. On
[machines of the organisation](own-machines.md#graphics-cards) it needs nothing more. In our cloud it takes three things: a provider whose runners have a card
([Kubernetes](runner-hosting.md#nodes-with-a-graphics-card)), the switch `cloud.gpu_size`, and a plan that names `gpu` in `runner.resource_classes`; a plan without a list has every size but this one. A workspace whose
size has no card any more keeps running, and does not start again until it gets another size (409 `no_machine` with `problem: "no_card"`). Environments, the machines of threads and the workspaces of
agents have the first three sizes only.

The sizes are `RESOURCE_CLASSES` in `provider.ts` (OPS-08 measures them). A new class or time zone applies at the next
start. Limits per organisation come from its plan ([usage-and-quotas.md](usage-and-quotas.md#enforcement)): create
checks `workspaces.max` (on the `default` plan `PLATFORM_DEFAULT_MAX_WORKSPACES`, 20) and then the start's limits;
every start and wake checks `runners.running.max` (`PLATFORM_DEFAULT_MAX_RUNNING`, 3 running at once),
`runner.resource_classes` and `runner.seconds.monthly` below 100%. A refusal answers 402 `quota_exceeded` with
`details: { limitKey, limit, used, resetsAt }`. Across every organisation, `PLATFORM_MAX_RUNNING_RUNNERS` (OPS-13)
caps the runners of the environment: a create, start or wake past it answers 503 `capacity_full` with
`Retry-After: 60`, and a scheduled wake is tried again 5 minutes later. A workspace or an organisation an operator
suspended (OPS-13, [abuse.md](../runbooks/abuse.md)) does not start: a start or wake answers 403 `workspace_suspended`
(the gateway closes 4102 `workspace_suspended`), and every route of a suspended organisation answers 403
`org_suspended`, creates included. The suspension asks every workspace that should run to stop (reason `suspended`,
`workspace.stopped` by the operator) with a `runner.reconcile` job in the same transaction, so the worker stops the
runners within seconds; it takes the organisation's limit lock first, the lock every create, start and wake takes
before it reads the suspension, so a start either sees it or is stopped by it. Rate limits: creates 10 an hour per person, starts and stops 30 an hour per workspace
(counted after authorization), other writes 60 a minute and reads 300 a minute per person.

**A stop that a person presses asks first when work would break off.** The pages send `{ "unlessAtWork": true }` with `POST …/stop`. When the newest heartbeat of the
runner (at most 90 seconds old) names an agent's answer, a thread, a turn of a project's coordinator, a task or a workflow, nothing is stopped and the answer is 409
with `details.reason: workspace_at_work`; the page then asks, and sends the stop without it when the person says so (`apps/platform-api/src/modules/runners/at-work.ts`).
Somebody who only reads, an open terminal or a running program do not count. Without the field a stop stops, as before: scripts and older pages change nothing. So that this
is true a moment after work has begun, the runner tells the beginning and the end of work at once, also when the three other changes of a minute are used up
(`QUICK_BEATS_FOR_WORK` in `apps/cloud-runner/src/heartbeat.ts`); after nine in a minute the clock's next heartbeat tells it.

## The line

TIM-4, `line/`. When every workspace is busy, a request is not refused: it waits in the line of its
organisation and begins by itself. A request is a question to an agent, a job, a part of a run, a run of the test agent, a session with a
lost program, a question to Studio's assistant, or a start of a workspace in Cowork. Each is one row of `workspace_line`
from the moment it is asked for until its work is over; its `subject` (`chat:<answer>`, `job:<job>`, `workspace:<workspace>`) makes the
same request twice one.

**Who begins.** One transaction decides, under the organisation's limit lock (`round` in `line/line.ts`): it puts everybody who waits in
order (`line/order.ts`, a pure function) and starts as many workspaces as there are places. The order:

1. Questions of people come first (rank 1), then work that somebody waits for (2), then work in the background (3). Each 15 minutes of waiting
   moves a request up by one rank, so nothing waits for ever.
2. Among equal ranks people take turns: who had the fewest workspaces since the oldest of these requests came goes first.
3. Then the oldest first.

A request whose workspace runs already needs no place and begins at once, unless somebody has waited for more than 2 minutes: then it takes
its turn, so that the parts of a long run let the questions of others in between.

**How many run.** `runners.running.max` of the plan, and `PLATFORM_MAX_RUNNING_RUNNERS` for the environment. A workspace that was asked to
stop counts until its machine is gone (`runner_capacity.draining` for the environment), so that there is never one more than allowed. A plan
that allows none at all refuses, as without the line. So do the hours of the plan, a suspension, a workspace that failed or was deleted.

**A place becomes free** when a workspace stops, fails or is deleted: the reconciler queues `runners.line_advance` in the same transaction.
While somebody waits, the workspace of an agent goes to sleep as soon as it rests (`line/room.ts`): no open connection, no request at
work in it, and the runner said that it is not busy, around or after the end of its last work. Without such a word it has to be quiet for 45
seconds. A workspace of a person is never stopped for somebody else. One that hangs is given up: its runner said nothing for 10
minutes, or says "busy" 10 minutes after its last work ended for a reason other than a clone, a terminal, a person or a script.

**Who goes on with the work.** The row holds the job that does (`resume`: a kind and ids, never a text). It is queued in the transaction that
gives the place, so a server that stops loses nothing. Work that has its place and did not begin within 90 seconds is begun again. A
request without such a job (a page that reads a file) leaves when nobody asked again for 60 seconds. When a person left the organisation, their
work is begun without waiting, so that its own check ends it.

**How long it takes** (`line/estimate.ts`): the running work ends after the usual time of its kind, out of the last 500 pieces of work of the
organisation (with fewer than 5 of a kind a fixed value counts), and the line is played through from there. In the
evaluation 91 of 100 estimates were right within a factor of two.

### Who is busy

`GET /api/v1/orgs/:orgId/workspace-line` and `GET /api/v1/orgs/:orgId/spec-projects/:projectId/workspace-line` (the same answer, also for
people who are only in that project, such as guests) say how many workspaces run and may run, how many requests wait, the person's own
requests with their place and about how long it takes, and the workspaces that are in use (`line/who.ts`). What the list says about others:

- Work that a project shows its people anyway (jobs, long runs, tests, sessions with lost programs, cloud runs) comes with the name of its person,
  for whoever may open that project. For everybody else it is only "an agent, since 14:05". Only own work has a title: not everybody in a project
  may read every page of it.
- A question to an agent and an answer of Studio's assistant belong to one person. Others see that one is answered, never whose, about what
  or its id. A workspace of Cowork shows its name and owner to whoever may see it in the list of workspaces.
- A guest gets the numbers and their own requests, not the list.

Own work names what it is (`work`), and is stopped with the route that this kind of work has already. For the work of others,
`POST .../workspace-line/workspaces/:workspaceId/ask` tells its people that somebody waits (`workspace.asked_for`): once an hour for each
workspace, only while a request of the asking person waits, and it stops nothing.

A question that waits is changed with `PATCH /api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId` (`specs/agent-chat/in-line.ts`). It
keeps its place. `was` is the text the person saw: another text in the meantime answers 409, and so does a question whose answer began.

The worker looks at every line each 5 seconds as well (`runners.line`), for what no transaction said: a runner that went away, a limit
that was raised. Rows are deleted 30 days after their work ended.

With the switch off nobody joins a line: a start past the limit is refused as before. Who waits already goes on.

**In the web app** one store for each organisation or project reads the line (`apps/web/src/cloud/line/line-store.ts`): each 5 seconds while something of the
person waits, otherwise each half minute, and only while the page is in front. `useWorkInLine` and `useProjectWorkInLine` give a page the card for its
work, or nothing.

## A machine for a thread

Behind `cloud.thread_machines` (MCH-1, `threads/`, [ADR 0045](../adr/0045-a-thread-machine-is-a-hidden-workspace.md)). The threads of a workspace share
its processor, memory, ports and disk. A thread that needs more gets a machine of its own, which begins with everything that is on the workspace's
disk: the checkouts with what is not committed, installed packages, caches and databases.

**What it is.** A row of `workspaces` of the kind `thread`, whose `thread_of` is the workspace, and a row of `thread_machines` with whose thread it
is. So its start, its place in the [line](#the-line), the limits, the restarts, the idle stop and the seconds that are paid for are those of every
workspace. No list, page or setting shows it as a workspace, it does not count for `workspaces.max`, and it has no list of people: whoever may
open the workspace may open its machines, with the same role, asked at that moment ([who may connect](#who-may-connect-and-why)). A
suspension, a new owner and the deletion of a workspace go for its machines too.

| Route, below `/api/v1/orgs/:orgId/workspaces/:workspaceId/thread-machines` | Who | What it does |
| --- | --- | --- |
| `GET /`, `GET /:machineId` | whoever may open the workspace | The machines: state, place in the line, size, how long it took to start, seconds and cost so far, when it goes |
| `GET /:machineId/load` | the same | Processor, memory and disk in use, measured in the machine at most every 2 seconds; `null` while it does not run |
| `POST /` with `{ threadId, resourceClass? }` | its owner and editors, admins of the organisation | A machine for the thread. One that is there starts again with its disk: one thread has one machine, however often and from however many servers it is asked for |
| `POST /:machineId/stop` | the same | It sleeps with its disk, or leaves the line |
| `PATCH /:machineId` with `{ keep }` | the same | Keep it 30 days instead of 6 hours after the thread is over, or not any more |
| `DELETE /:machineId` with `{ now? }` | the same | The thread is over. With `now` the machine and its disk go at once |

**The way to a machine.** The start asks the line (`rank` 2). When there is a free machine, the reconciler asks `diskFor` for the disk: a copy
of the workspace's disk that is not cut yet is shared, otherwise a row in `workspace_copies` and a job `runner.thread_copy` are made. So a
thread finds everything that was on the disk when its machine was free for it, and threads that start together need one copy. The job
(`threads/copies.ts`) takes it as [Copies of a volume](#copies-of-a-volume-for-threads) says; its name is in the row before the provider is
asked for anything, so a server that ends at any moment leaves nothing that nobody knows. Then the volume is made from the copy, and the
runner removes what a thread may not have before anything else runs. A workspace that sleeps is copied without waking it.

**What it does not have.** The chats of the workspace, its credentials and its protector key stay in the workspace. Secrets, rules, skills, connections
and the credentials for Git are the workspace's, asked for with its id (`RunnerPrincipal.homeWorkspaceId`), so taking one away works
for the threads too. What a thread's runner reports is stored under the workspace, with the rights of the workspace.

**When it cannot start,** the machine says why (`problem`) and goes on trying where that can help; it never falls back to the workspace's own
machine. One that is killed before it is ready starts again by itself, as often as a running one does: nobody stands by it to press Start. The threads of a workspace on a [machine of the customer](own-machines.md) get none yet (409 `on_own_machine`).

| `problem` | What happened | What happens next |
| --- | --- | --- |
| `no_room` | The provider has no place for the machine or its disk now | Tried again after 10 seconds to 5 minutes, for half an hour; then `failed` |
| `runner_outdated` | The workspace runs an image from before MCH-1, which cannot hold still | `failed`; restart the workspace, then start the thread's machine again |
| `no_disk` | The workspace never ran, or is gone | `failed` |
| `copy_failed` | Five tries to copy the disk failed | `failed`; a start tries again |
| the reasons of a workspace (`start_timeout`, `crash_loop`, …) | As [there](#states-and-transitions) | As there |

**The end.** When a thread is over its machine stops at once, and the disk goes 6 hours later, so that somebody who comes back finds everything. A
start in between takes it back. With "Keep it" it stays 30 days. A thread that nobody ends is over when its machine slept for 30 days. A
workspace has machines for at most 20 threads: for one more, the one that is over for the longest time goes, never one that is
kept. The job `runner.threads` (every minute) looks after all of this, and again after what a server left behind; `runners.copies` (every 30 minutes)
deletes copies at the provider that no row names, of threads and of [environments](environments.md). The disk of a thread has no backups, and is not restored with an organisation
whose deletion is undone.

**What it costs.** The seconds are recorded for the workspace, as its own are, and once more for each machine
([usage](usage-and-quotas.md#the-machines-of-threads)). `RUNNER_HOUR_PRICES_USD` says what an hour of each size costs; without it no cost is shown.

### How a thread works there

MCH-2, behind the same switch. A workstream says where its threads work (**Workstream settings, Threads, Threads work on**), and a person
says it for one thread before it starts. The code is `packages/server-core/src/threads/far/`; `apps/cloud-runner/src/thread-machine.ts` connects it with the platform.

**The coordinator stays in the workspace, the thread's chat runs on its machine.** That machine has the whole engine, for this one thread. The
workspace has the thread's record, its chats and its files as the machine told them last, so every page works with the workspace alone, also while the machine sleeps.

| What goes where | When | What it is |
| --- | --- | --- |
| Workspace to machine: the kit | at each start of the machine | settings of the workspace and the workstream, memory, instructions, skills, sources and variables, and the thread with its chats. Never another chat, another workstream, or the file with the sign-ins: the machine asks for the sign-ins that this thread may use, and what renews one stays in the workspace |
| Workspace to machine: notes | when somebody writes, answers, stops, resolves … | each has a number and is on the workspace's disk before it is sent. The machine writes down which one it did last, so each is done once |
| Machine to workspace: what is now | as it happens, a few times a second at most | the record, the end of each chat, new files. A message that is lost is told again with the next one, and one that comes twice changes nothing |
| Machine to workspace: the work | after each turn, and before the machine goes | the branch, and what is not committed, as a Git bundle. So nothing goes with the machine, also when the workstream opens no pull request |
| A page's call that needs the machine | when somebody opens a file, a terminal, the browser, the app | the workspace checks the rights and hands the call on; the machine checks them once more. `far/router.ts` names each call that may go there |

**The line.** Neither has the other's address or a key for it. Each message is a request of its runner to platform-api, which looks up who belongs to whom and calls the other runner:

| Internal route, below `/internal/v1/runner` | Who calls | What it does |
| --- | --- | --- |
| `GET /thread-machines` | the workspace | Whether there are machines, in which sizes, how many at once, and those that are there |
| `POST /thread-machines/start`, `/rest` | the workspace | A machine for a thread; let it sleep, or let it go. In the name of a person, with their role at that moment, or of the workspace itself |
| `POST /thread-machines/call` | the workspace | A message for the machine, or a page's call for it |
| `POST /thread-home` | the machine | A message for its workspace; the workspace wakes up for a report, a question and the like |

platform-api keeps none of it: no message, no text of a chat, neither in the database nor in a log.

**What stays the workspace's alone:** notifications, the watch over pull requests and checks, schedules, the memory (what the thread wants to remember is a
proposal, which a person accepts), Apply to my folder and the merge.

**When something is not there.** Without a place for one more machine the thread waits, and its card says its place in the line. When there can be none (the switch is off, a
workspace on a machine of the customer), it works in the workspace. When the machine cannot start, a thread that had not begun fails, and its card says why; one that had begun waits, with **Try again**. While the line is
cut both go on; what was said meanwhile is told when it is back. A machine that is killed starts again and goes on with the last step. A finished thread that nobody uses
for ten minutes gives its machine back; while its app is [shared](previews.md) it only sleeps.

**Measured.** `bun scripts/thread-machines-eval/run.ts start` takes the time from the request to the first command and the pause of the
workspace, `kill` kills containers at random places, both on the local stack with real containers. On a machine with 4 processors and a workspace of 2.1 GB in 20,000 files (31 December 2026) 20 threads
had their first command after 8.5 seconds (median; 95 of 100 within 8.9), and a program of the workspace that writes all the time waited
0.26 seconds at the most.

**With the switch off** no new machine is started. What is there can be seen, stopped and deleted, and goes at its time.

## Idle stop and scheduled wakes

**Idle stop** (`idle.ts`, job `runner.idle_check` every minute). A `running` workspace (desired `running`) is stopped
with reason `idle` when all four hold:

1. no open gateway connection (`openConnections` is 0);
2. the runner reports `busy: false`. What the runner does for itself is not work: its refresh of the connected
   repositories every 10 minutes runs in the background, so it neither holds a stop nor starts the idle time again.
   What only stands there is work for a while ([below](#what-only-stands-there));
3. the later of `last_active_at` and the time it became `running` is at least `idle_stop_minutes` (5 to 240, default
   30) ago. Counting from the start means a workspace that was last active before its previous stop gets its full
   idle time after a wake. One that woke up by itself (`scheduled`, `github_event` and the events of the other Git servers)
   and that nobody used since rests for 5 minutes at the most (`ALONE_STOP_MINUTES`): nobody is there who would come back in a moment.
   With the first connection or request of a person its reason is `connect`, and the workspace's own time holds;
4. no scheduled wake is due: its `next_wake_at` is unset or more than 2 minutes ahead
   (`IDLE_WAKE_GUARD_SECONDS`). A workspace that would be woken within two checks keeps running, since a stop then
   could take longer than the time left until its task. From its wake time until the task starts the runner reports
   itself busy (`scheduled_run`), which is condition 2.

The inputs come from a `WorkspaceActivitySource` that other issues register with `registerWorkspaceActivitySource`:
PLT-08 the open connections, PLT-15 `runnerBusy` from the heartbeat (main.ts registers it; busy when the active
instance's last heartbeat reports `busy` or a client; RUN-08 decides what is busy). Each registers its half; a later
registration replaces the earlier one, and the returned remover takes back only its own. **`busy: null` (unknown: no
heartbeat yet, or none in 90 s) counts as busy**, so a runner is never stopped on missing information. A workspace with an open connection or
`busy: true` gets `last_active_at` moved to now (only forward). A source that throws counts as unknown and logs
`runner_activity_source_failed`. The stop is rechecked under the workspace's lock (still running, still desired
running, `last_active_at` unchanged), so activity that arrived during the check wins. Each stop is audited
`workspace.stopped` (`reason: idle`) and logged `workspace_idle_stop`. PLT-11's quota stops use reason `quota` ([usage-and-quotas.md](usage-and-quotas.md#warnings-and-stops)). OPS-13's abuse
detector (job `abuse.detect`, every 5 minutes on the worker) stops a workspace whose runner used 90% or more of its CPU
for 60 minutes without agent work, with reason `abuse` (audited `workspace.stopped` by the system), and suspends one
that connects to a listed mining pool ([abuse.md](../runbooks/abuse.md#the-abuse-detector)).

### What only stands there

Some things keep a workspace running although nobody uses it. Each has an end, so that a forgotten one does not cost a whole weekend:

| What | Keeps the workspace running | Then |
| --- | --- | --- |
| A page of it that is open in a browser | While somebody uses it. After ten minutes without a touch, and with no work, upload or answer under way, the page lets its connection rest (`apps/web/src/last-use.ts`) | The workspace's idle time begins. The page connects again with the first touch, and wakes the workspace if it has stopped |
| A preview of an app that is open in a browser | While its page asks for something, until 12 hours after somebody opened a page of it or followed a link there (`LEFT_OPEN_MS` in `apps/cloud-runner/src/previews.ts`) | What the page asks by itself is no longer use. It wakes nothing either |
| A test server, a debug session | 2 hours after it came, or after the last request of a person | It ends with the workspace |
| A test server or a command in a terminal that still works: it writes, or the programs of the workspace compute | A day, as long as it shows that at least every 15 minutes | The same |
| A chat or a thread that asked somebody and waits | 16 hours: what was asked in the late afternoon still stands there the next morning | The question stays in the chat and in the [list of all work](all-work.md): an answer wakes the workspace and goes on from there. A thread that waited for an approval asks again as soon as somebody is there |

The times are in `apps/cloud-runner/src/activity.ts`, which reports them. Work elsewhere in the workspace does not begin them anew: a task that runs each hour does not
keep a forgotten server up.

**Room under the limit** (`resting-agents.ts`). Agent workspaces and Studio's count toward `runners.running.max`, but
nobody sees them in the list under Agents. When a create or a start would pass the limit, the agent workspace that rests
longest is asked to stop in the same transaction (`idle`, audited like any idle stop) and the start goes on: conditions 1,
2 and 4 hold for it, and nothing used it for 2 minutes (`AGENT_REST_MINUTES`; `ensureRunning` moves `last_active_at` each
time a service asks for a runner that runs). Its next question or job starts it again. The workspaces people opened are never stopped for
this: when only those and working agents are left, the answer is 402 `quota_exceeded`.

**A changed list of allowed hosts** (`resting-agents.ts`). A runner gets the organisation's list when it starts, and nobody
can stop and start an agent's workspace by hand. So an agent workspace whose runner started before the list last changed
(`settings.egress.changedAt`) is stopped by the idle check after 45 seconds of rest (`AGENT_NETWORK_REST_MINUTES`) and not
after its `idle_stop_minutes`. A run with the test agent and a session with a lost program ask for this before their first
page (`renewAgentNetwork`): they wait up to 2 minutes for the agent to rest. When others work in it for longer, they go on
with the old list (`tests.agent_run.old_network` in the log).

**Scheduled wakes.** Each reconciler pass first wakes every `stopped` workspace whose `next_wake_at` has come
(`ensureRunning` reason `scheduled`, audited `workspace.started` with `reason: scheduled`, logged
`workspace_scheduled_wake`). `next_wake_at` is cleared when the runner starts and set again from its heartbeat's
`nextWakeAt` (PLT-15, for RUN-08's scheduled tasks; a time already passed is stored as none, which is why the
runner names, in the last minute before a task, the wake of the run after it). A workspace whose owner left the organisation is not woken. A wake refused by
the running limit is logged `workspace_scheduled_wake_refused` and tried again 5 minutes later. PLT-15 also wakes a
stopped workspace for a GitHub event its runner watches (`github_event`; a GitLab connection's, RUN-19, `gitlab_event`; an Azure DevOps connection's, RPO-3.3, `azure_devops_event`; a Bitbucket connection's, RPO-4, `bitbucket_event`; at most once per workspace per 5 minutes;
[runner-control-channel.md](runner-control-channel.md#watches-and-github-wakes)).

## ensureRunning

`ensureRunning(orgId, workspaceId, reason)` (reason `connect`, `api_start`, `scheduled`, `github_event`,
`gitlab_event`, `azure_devops_event` or `platform_call`) sets `desired_state = running` when the workspace is stopped, queues a reconcile and resolves with
the runner's endpoint once the state is `running`, or rejects with `workspace_unavailable` after
`RUNNER_START_TIMEOUT_SECONDS`. It wakes as soon as the workspace's `workspace_state` notification arrives (PLT-02's
`Db.listen`, on its dedicated listener connection) and also reads the row every 500 ms, which is what guarantees an
answer when a notification is missed. A `failed` workspace is woken only by a person's start (`api_start`), and a project agent's workspace
also by a `platform_call` from one minute after it failed.

When it changes the desired state, `ensureRunning` writes `workspace.started` (`{ reason, from_state }`) in the same
transaction, with the caller's actor (`opts.actor`, default `system` `runners.ensure_running`; PLT-15's `callRunner`
passes `platform:<service>`). Two more entry points share it: `wake(orgId, workspaceId, reason, opts?)` asks the same
without waiting and answers `woken` or `already` (PLT-15's GitHub wakes), and `runningEndpoint(orgId, workspaceId)`
only looks: the endpoint and active instance of a running runner, or null (`callRunner` with `wake: false`).

## The runner image

Which image a new runner instance gets is the `runner_image` platform setting (`platform_settings`, a global table
that only `Db.system('runner.reconcile')` reads and `Db.system('settings.write')` writes):

```json
{ "image": "registry.example.com/nexgile/cloud-runner@sha256:…", "canaryImage": "…@sha256:…", "canaryPercent": 10 }
```

- `canaryPercent` (0 to 100, whole numbers) of the workspaces get `canaryImage`: a workspace is in the canary when
  `sha256(workspaceId + ":" + canaryImage)` modulo 100 is below `canaryPercent`. The choice is stable (the same
  workspaces at every start), raising the share keeps the ones already in it, and a new canary image picks a new
  sample. `canaryImage` is required when `canaryPercent` is above 0.
- Without the setting, `RUNNER_IMAGE` applies (default `nexgile/cloud-runner:dev`).
- Images must be pinned by digest (`…@sha256:<64 hex>`) in `staging` and `production`; tags are fine in `development`
  and `test`. A reference is at most 200 characters.
- A running runner keeps its image: the setting applies at the next start or wake (every start is a new runner
  instance, and the Docker provider recreates the container on the same volume).
- A stored value that no longer passes the schema, or that names a tag instead of a digest in `staging` or
  `production` (a row written around the script), is ignored (`RUNNER_IMAGE` applies) and logged
  `runner_image_setting_invalid` with the names of the failing fields (or `not_pinned_by_digest`).

Change it with `scripts/settings.ts` (run from `apps/platform-api`, so it reads the service's settings; add
`--env-file=../../infra/.env.local` against the local stack). OPS-03's rollout jobs call the same script:

```sh
bun scripts/settings.ts get runner_image
bun scripts/settings.ts set runner_image '{"image":"…@sha256:…","canaryImage":"…@sha256:…","canaryPercent":10}' --by ops.deploy-42
bun scripts/settings.ts delete runner_image --by ops.rollback-42
bun scripts/settings.ts list
```

`set` checks the value before connecting: a value that fails names each field (`canaryPercent: …`) and writes
nothing (exit 1). A stored change writes a `platform.setting_changed` audit row in the same transaction (the changed
fields, the images and the share; `--by` is the actor, default `settings.ts`). Storing the same value again changes
nothing and writes no audit row. Exit codes: 0 done, 1 refused by the value or the database, 2 usage.

**Rolling out an image:** set `canaryImage` with a small `canaryPercent`, watch `runner_failures_total` and
`runner_wake_seconds`, raise the share, then make it `image` with `canaryPercent: 0`. **Rolling back:** set the
previous `image` with `canaryPercent: 0`; workspaces get it at their next start (stop the affected ones to apply it
at once).

## Providers

`RunnerProvider` (`provider.ts`) is everything platform-api needs from a place that runs runners:

| Method | What it does |
| --- | --- |
| `ensureVolume(spec)` | Creates the workspace's one volume (mounted at `/data`; RUN-04's layout below it) if it is missing |
| `create(spec)`, `start(ref)` | A runner for a new runner instance, then starts it |
| `wake(ref, spec)` | Starts a stopped workspace as the new instance in `spec` (new id, bootstrap token, image) on the same volume |
| `stop(ref, { graceSeconds })` | Stops it; the volume stays |
| `delete(ref)`, `deleteVolume(volumeRef)` | Removes the runner only; removes the volume |
| `status(ref)` | `phase` (`absent`, `created`, `starting`, `running`, `stopping`, `stopped`, `failed`) and the RPC and health endpoints, reachable from platform-api only |
| `listManaged()` | Every runner it has, with the workspace and runner instance ids of its labels |
| `onRunning?(ref)` | Called once when the instance becomes `running` (the Docker provider deletes the bootstrap file and keeps its folder) |
| `listWorkspaceResources?()`, `deleteWorkspaceResources?(id)` | Per-workspace resources besides the runner (RUN-09's egress gateway), for the orphan clean-up |
| `runnerPlatformUrl`, `reachableFromRunner(url)` | platform-api's internal listener, and a host URL, as a runner reaches them |

Every method is idempotent (stopping a stopped runner succeeds) and a ref may be used by two calls at once. A
`RunnerSpec` carries the ids, the image, the resource class, the volume, the non-secret environment (`env.ts`), the
bootstrap token (delivered as a file, never logged), RUN-09's security profile and the labels `nexgile.org`,
`nexgile.workspace`, `nexgile.instance` and `nexgile.managed=1`.

**Adding a provider:**

1. Implement `RunnerProvider` in `providers/<name>.ts`. Pass ids, never values a person typed, to the host; never put
   the bootstrap token in an argument, an environment value, a label or a log line.
2. Pass the contract suite `provider-contract.ts`: call `runProviderContract('<name>', async () => ({ provider, image,
   volume?, cleanup }))` from a test (or `{ skip: 'why' }` when the host is not available). It covers create, start,
   status running, stop keeping the volume, wake, delete, deleteVolume, listManaged, idempotency and concurrent calls
   on one ref. `providers/fake.test.ts` and `test/docker-provider.integration.ts` are the two callers today.
3. Add the name to `RUNNER_PROVIDERS` in `config.ts`, build it in `providerFor` (`runners/index.ts`), and decide in
   which environments it may run (the startup check refuses `fake` and `docker` in `staging` and `production`).
4. Document its settings in [platform-api.md](platform-api.md) and its caveats here.

`FakeRunnerProvider` (`providers/fake.ts`) keeps runners in memory, reports `running` right after `start`, counts
calls per method and has failure switches for tests. It is the `test` default.

### Copies of a volume, for threads

`RunnerProvider.copies` (`volume-copies.ts`, MCH-1) copies the volume of a workspace while it runs, so that the machine of a
thread starts with all of its files. It is not `VolumeSnapshots`, which makes backups: a copy is there within seconds, serves
the threads that start close together, and goes afterwards. Why it is built this way:
[ADR 0045](../adr/0045-a-thread-machine-is-a-hidden-workspace.md).

A copy is made in steps, because the workspace must not write in one of them:

1. `begin(copyRef, { orgId, workspaceId })` does what can be done while the workspace works.
2. platform-api asks the runner to hold still (`machine:hold`,
   [the runner's README](../../apps/cloud-runner/README.md#the-volume-of-a-thread-mch-1)). Every program of the workspace
   stands still between two writes, so that a copy of this moment is what the disk would be after a power cut. Git and
   databases are built to open that.
3. `cut()` ends with the content of this moment fixed. The runner lets the programs go on.
4. `settled()` waits until the copy can be used.

If the runner had to let go before the cut had ended (`holdMaxMs`), the copy is deleted and made again. From the third try on, a host that copies files leaves out what is
in the [databases beside the workspace](databases-in-a-workspace.md) (`CopySource.withoutDatabases`, `databases: false` in the log): more of them may change than can be copied in
that time. The thread's servers are then filled by their file, as at the beginning.

| | Docker | Fly.io | Kubernetes |
| --- | --- | --- | --- |
| The copy | a volume `nexgile-copy-<id>` with the files | a fork of the volume (`source_volume_id`) | a `VolumeSnapshot` |
| What `begin` does | copies all files, then what changed, until little is left | nothing | nothing |
| What `cut` does | copies the last changes | creates the fork | creates the snapshot and waits until the storage has taken it |
| The volume of a thread | an overlay on the copy: all threads read the same files, and each one keeps what it changes | a fork of the copy | a claim with the snapshot as its source |
| When the copy can go | when the last volume made from it is gone (`neededUntil: 'volume_deleted'`) | once the threads have started | once the threads have started |
| What the copy holds | only what a thread gets | the whole disk; the runner of the thread removes the rest first | as Fly.io |

**What was not proven.** Fly.io and Kubernetes were tested against their doubles (`providers/fly-fake-api.ts`, the fake API
server of `kubernetes-host.test.ts`) and not in an account. Fly.io documents that a fork copies the blocks of a volume, but
not at which moment of the call the content is fixed. The hold covers the whole call, so it is safe if that moment lies within
it. `VolumeSnapshots` cannot serve threads there: a snapshot that is asked for is made in the background at a time nobody
is told.

`ensureVolume` takes `from: { copyRef }`. A copy, and a volume made from one, carry the labels of this platform, and
`listCopies()` answers only for them, so that the daily clean-up never sees those of another installation.
`volume-copies-contract.ts` is the suite that every binding passes.

The production adapter for staging and production is `HostedRunnerProvider` (`providers/hosted.ts`, OPS-11), written
against a provider-neutral `RunnerHost`; `RUNNER_PROVIDER=kubernetes` binds it to the runners' Kubernetes cluster
(`providers/kubernetes-host.ts`, OPS-11 M2). See [runner-hosting.md](runner-hosting.md).

## The Docker provider (development)

`RUNNER_PROVIDER=docker` (the `development` default) runs runners as containers on the local Docker daemon
(`providers/docker.ts`). Build the image first: `docker container create --pull never` never pulls, so a missing
image ends `failed` (`provider_error`). Use the stub (`docker build -t nexgile/runner-stub:dev
apps/platform-api/test/fixtures/runner-stub` and `RUNNER_IMAGE=nexgile/runner-stub:dev`) until RUN-02's image is in
use; `bun run runner:image` builds RUN-02's. The stub registers with its bootstrap token and heartbeats (PLT-15), so
the internal listener must be reachable at `RUNNER_DOCKER_PLATFORM_URL` for a workspace to become `running`.

- Volume `nexgile-ws-<workspaceId>`, container `nexgile-runner-<runnerInstanceId>` on `RUNNER_DOCKER_NETWORK`
  (default `nexgile-runners`, created when missing). Limits (`--cpus`, `--memory`, `--memory-swap`, `--pids-limit`)
  always come from the resource class. RPC (9100) and health (9101) are published on `127.0.0.1` only.
- **No volume size limit:** a Docker named volume cannot be limited, so the class's disk size is not enforced.
- **The bootstrap file:** a file cannot be copied into a tmpfs before a container starts, so the token is written to
  `<RUNNER_DOCKER_BOOTSTRAP_DIR>/<runnerInstanceId>/runner-credential` (parent folder 0700, so other users of the
  host cannot reach it) and bind-mounted read-only at `/run/nexgile-bootstrap`. The runner's delete of the file fails
  on the read-only mount (RUN-01 logs it once; the token is single use), so the provider empties the host folder at
  `onRunning` and deletes it at `stop`, `wake` and `delete`. The folder itself stays while the runner runs: bubblewrap
  cannot mount the tmpfs that hides `/run/nexgile-bootstrap` on a deleted folder, and a command that checked the
  folder just before it went failed (a workspace's first checkout, 15 Dec 2026). The folder is under
  `apps/platform-api/.data/`, which git ignores.
- **`PLATFORM_INTERNAL_HOST` on Linux:** runners reach platform-api at `RUNNER_DOCKER_PLATFORM_URL` (default
  `http://host.docker.internal:<PLATFORM_INTERNAL_PORT>`, with `--add-host=host.docker.internal:host-gateway`). On
  Docker Engine for Linux that name is the bridge gateway (172.17.0.1 by default), not `127.0.0.1`, so the internal
  listener must listen there too (`PLATFORM_INTERNAL_HOST=172.17.0.1`, which OPS-01's provider mode sets). Startup
  warns `runner_docker_internal_host_loopback` otherwise. Loopback host URLs given to runners (the fake GitHub) are
  rewritten to `host.docker.internal` by `reachableFromRunner`.
- With the fake GitHub's certificate present (`RUNNER_DOCKER_DEV_GH_CA_FILE`, development only), runners get
  `NEXGILE_DEV_GH_HOST` and `NEXGILE_DEV_GH_CA_FILE` for RUN-03's `gh` wrapper.
- With the fake GitLab's certificate present (`RUNNER_DOCKER_DEV_GITLAB_CA_FILE`, development only, RUN-19), runners
  get `NEXGILE_DEV_GITLAB_HOST=host.docker.internal:4111`, `NEXGILE_DEV_GITLAB_CA_FILE` and `NODE_EXTRA_CA_CERTS` with
  a read-only mount of it. A workspace's GitLab and generic connection hosts join its egress list as the runner
  reaches them (`reachableHost`: `localhost:4111` becomes `host.docker.internal:4111`).
- **RUN-09's security profile:** every runner spec gets `{ profile: 'runner', dockerArgs }` from the provider's
  `runnerSecurity` (`providers/docker-security.ts`, read from `RUNNER_DOCKER_SECURITY_DIR`, default
  `infra/runner/security`): `--user 10001:10001`, `--read-only`, `--cap-drop ALL`, `no-new-privileges`, RUN-09's
  seccomp profile, `apparmor=nexgile-runner`, `systempaths=unconfined` and RUN-09's tmpfs mounts, the same arguments
  as RUN-09's `dockerRunArgs()`. Under Docker's default seccomp profile and masked `/proc` bubblewrap cannot create
  its namespaces, and since RUN-16 such a runner answers `/ready` 503 (`sandbox`) and refuses every connection.
  Docker ignores `apparmor=` on a host without AppArmor (Docker Desktop, WSL 2); on a host with it, load the profile
  once per boot with `sudo infra/runner/security/load-apparmor.sh`, or the start fails with that instruction.
  Startup refuses a folder without RUN-09's files or with a weaker profile. The fake provider's specs keep
  `{ profile: 'none' }`.
- `docker` is refused in `staging` and `production`: it publishes ports on loopback, writes the token to a host file
  and sets no TLS variables. In `development`, platform-api registers RUN-09's egress gateway with
  `registerDockerEgress` at start (`wireDockerEgress`, providers/docker-egress-wiring.ts); in `test` nothing is
  registered and runners join `RUNNER_DOCKER_NETWORK` directly.
- **With an egress gateway registered:** `create` first calls the gateway's `start` with the workspace, the external
  network, the runner's platform URL, `runnerHost: 'runner'` and `runnerPorts: { rpc: 9100, health: 9101 }`. The
  runner then joins only the gateway's internal network, under the alias `runner` (`RUNNER_NETWORK_ALIAS`), so every
  runner instance of the workspace is found under the same name after a wake. It publishes no port, because Docker
  publishes none for a container that is only on an `--internal` network; the gateway publishes them and relays them
  to `runner`. `status` takes the endpoint from the gateway's `ports(workspaceId)` (the host ports it published on
  127.0.0.1), and gives none while that answers null. The gateway's `runnerEnv` (the proxy variables, upper and lower
  case) is added to the runner's environment; `delete` and the orphan clean-up call its `stop`.

## Orphans and left-over resources

`runner.orphans` (every 10 minutes) compares the provider's `listManaged()` with the database:

- A runner whose instance is the workspace's active one is kept. So is the stopped runner of a `stopped` workspace
  whose `provider_ref` names it (a provider may keep it for the next wake).
- Any other runner (no instance row, an instance that stopped, a deleted workspace) is removed (`delete`, the runner
  only, never the volume) once it has been an orphan for `RUNNER_ORPHAN_GRACE_SECONDS` (default 3600, 60 to 604800),
  counted from the instance's `stopped_at` or, without one, from the sweep that first saw it. It is logged
  `runner_orphan_removed`, audited `runner.orphan_removed` and counted in `runner_orphans_removed_total`.
- A runner of that kind that belongs to a workspace which starts does not keep its disk for the grace: before the new
  runner is made, the old one is stopped with its time to write down what it has (at most 5 minutes), removed and audited
  in the same way. This is how it is after the database went back to an earlier moment
  ([restore-database.md](../runbooks/restore-database.md#switch-over)).
- RUN-09's egress resources (containers and networks labelled `nexgile.egress.workspace`, named `nexgile-egress-<id>`)
  of a workspace with no active runner instance are removed after the same grace (`runner_workspace_resources_removed`),
  counted from the stop of the workspace's last runner while the workspace is `stopped`, `failed` or `deleted`.

The grace keeps a runner that is being created, or one whose instance row a restarting platform-api has not written
yet, from being removed. Volumes are never orphans: they go only through `runner.volume_delete`.

## Jobs, logs, metrics and audit events

**Jobs** (worker role; none is registered without a provider): `runner.reconcile_all` every
`RUNNER_RECONCILE_INTERVAL_SECONDS` (default 15; scheduled wakes first, then every workspace that needs a step; logs
`runner_reconcile_pass` with the count, the woken and the duration), `runner.reconcile` for one workspace (queued by
the API and `ensureRunning`), `runner.idle_check` every minute (`runner_idle_check`), `runner.orphans` every 10
minutes (`runner_orphan_sweep`), `runners.line` every 5 seconds and `runners.line_advance` for one organisation ([the line](#the-line),
`runner_line_pass`, `runner_line_failed`), `runner.thread_copy` for one copy of a disk, `runner.threads` every minute and `runner.threads_forget`
every day ([the machines of threads](#a-machine-for-a-thread)), and `runner.volume_delete` after the retention time. One pass over 1,000 workspaces
with the fake provider takes well under 5 s (`test/reconciler-scale.integration.ts` prints it).

**Logs:** `workspace_state_changed`, `runner_provider_error` (method, workspace, message after
`redactSecretsInText`), `runner_stop_forced`, `workspace_idle_stop`, `runner_activity_source_failed`,
`workspace_scheduled_wake`, `workspace_scheduled_wake_refused`, `runner_image_setting_invalid`,
`runner_orphan_removed`, `runner_workspace_resources_removed`, `workspace_volume_deleted`, `runner_state_listen_failed`,
`thread_copy_ready` (how long the workspace stood still, and for how many machines), `thread_copy_later`, `thread_copy_failed`,
`thread_copy_delete_failed`, `thread_machine_sweep_failed`
and, with Docker, `runner_dev_gh_ca_missing` and `runner_docker_internal_host_loopback`.

**Metrics:** `runners_running{resource_class}`, `runner_start_seconds` (first instance to running),
`runner_wake_seconds` (wake or crash restart to running), `runner_failures_total{reason}`, `runner_restarts_total`,
`runner_orphans_removed_total` and `runner_provider_errors_total{method}`; of the line `runners_line_waiting`,
`runners_line_oldest_wait_seconds` and `runners_line_wait_seconds{kind}` (from the request to its place); of the machines of threads
`runner_thread_copies_total{outcome}` (`ready`, `retried`, `failed`) and `runner_thread_copy_hold_seconds` (how long a workspace stood still).

**Audit events** (catalogue in [audit-log.md](audit-log.md)): `workspace.created`, `workspace.updated`,
`workspace.started` and `workspace.stopped` (with the reason), `workspace.deleted`, `workspace.volume_deleted`,
`workspace.access_granted`, `workspace.access_revoked`, `workspace.transferred`, `workspace.owner_changed`,
`thread_machine.started`, `thread_machine.stopped`, `thread_machine.kept`, `thread_machine.ended`, `thread_machine.deleted`,
`runner.failed`, `runner.orphan_removed` and `platform.setting_changed`.

## Runbook

**A workspace stuck in `failed`.** Read why:

```sql
select state, state_reason, restart_count, provider_errors, retry_at, image from workspaces where id = '<id>';
select at, from_state, to_state, reason from workspace_events where workspace_id = '<id>' order by at desc limit 20;
```

- `start_timeout`: the runner did not pass its readiness checks in `RUNNER_START_TIMEOUT_SECONDS`. Look at the
  runner's own logs (`docker logs nexgile-runner-<instance id>` with Docker) and at `image`: a bad canary image shows
  as many `start_timeout`s in `runner_failures_total`; roll the setting back (above).
- `provider_error`: the provider kept failing (`runner_provider_error` names the method). Fix the host (Docker daemon,
  a missing image, the network).
- `crash_loop`: the runner crashed `RUNNER_MAX_RESTARTS` times in 10 minutes.
- `machine_away`: the workspace runs on a machine that the organisation connected itself, and that had no connection while the workspace started. It starts
  when somebody presses Start after the machine is back ([own-machines.md](own-machines.md)).
- `machine_removed`: that machine was removed from the organisation. The workspace cannot start any more and can only be deleted.

Then the owner (or an organisation admin) presses Start (`POST …/start`), which resets `restart_count`. Nothing wakes a
failed workspace by itself.

**Restoring a deleted workspace's volume, within the retention time.** The volume, the workspace's secrets and its
keys stay until `runner.volume_delete` runs `WORKSPACE_VOLUME_RETENTION_DAYS` after the delete, and that job does
nothing for a workspace that is no longer `deleted`. To restore one (as the database owner, for example `docker exec
nexgile-pg psql -U nexgile -d nexgile` locally):

```sql
select org_id, name, state, deleted_at, volume_ref from workspaces where id = '<id>';
select status, run_at from jobs where kind = 'runner.volume_delete' and payload->>'workspace_id' = '<id>' order by run_at desc limit 1;
begin;
update workspaces set state = 'stopped', desired_state = 'stopped', state_reason = 'restored', desired_reason = 'restored',
  deleted_at = null, state_changed_at = now(), provider_ref = null where id = '<id>' and state = 'deleted';
insert into workspace_events (id, org_id, workspace_id, from_state, to_state, reason, actor_type, actor_id)
  select gen_random_uuid(), org_id, id, 'deleted', 'stopped', 'restored', 'operator', '<your name>' from workspaces where id = '<id>';
commit;
```

Check first that the job's `run_at` is still in the future and that the volume exists (`docker volume inspect
<volume_ref>` with Docker). The restored workspace is `stopped` with its access list as it was; the owner starts it.
It counts toward the organisation's workspace limit again, which the SQL does not check. Record the restore in the
incident notes: the audit log has the `workspace.deleted` row but no restore row.

**A runner that will not go away.** `runner.orphans` removes it after the grace. To remove it at once with Docker:
`docker rm --force nexgile-runner-<instance id>` (the volume is kept). `docker ps -a --filter label=nexgile.managed=1`
lists every runner with its labels.

**A workspace stuck in `stopping`.** After 5 minutes the reconciler removes the runner (`runner_stop_forced`) and the
workspace becomes `stopped`; the volume is kept.

**Alerts for OPS-04:** `runner_failures_total` rising (by reason), `runner_provider_errors_total` rising,
`runner_orphans_removed_total` above a few an hour (something creates runners the database does not know), and
`runner_reconcile_pass` durations near `RUNNER_RECONCILE_INTERVAL_SECONDS`.

## Decisions

Where the code differs from the first plan of PLT-07, and why:

- **Extra columns on `workspaces`:** `desired_reason` (it becomes the reason of the transition), and `provider_errors`
  and `retry_at` (the backoff is stored, so another instance continues it).
- **The `runner.reconcile` dedupe key carries a time bucket** (`runner.reconcile:<workspace id>:<epoch ms / 100>`):
  dedupe keys are unique across all jobs ever queued, so a key of only the workspace id would block every later kick.
- **`docker` is refused in `staging` as well as `production`**, and the Docker provider never pulls (`--pull never`),
  so a slow pull never runs inside the reconciler's transaction.
- **`security.dockerArgs` may not set what the provider owns** (limits, name, network, ports, privileges, mounts on
  `/data`); such arguments are refused.
- **Access:** an owner whose organisation role becomes `viewer` stays the owner; a departed owner's `displayName` is
  `null` (PLT-04's row security shows members only); an organisation admin added to a workspace keeps the admin
  powers; the transfer route is for organisation owners and admins while the owner is gone; the access list holds at
  most 1000 rows; `createAgentWorkspace` returns the existing workspace of a spec project.
- **Orphans are counted from the instance's `stopped_at`** (or the first sweep that saw them) with a configurable
  grace (`RUNNER_ORPHAN_GRACE_SECONDS`), and a stopped workspace's runner named by its `provider_ref` is not an orphan.
- **Idle time counts from the later of `last_active_at` and the start**, so a wake after a long stop gets the full
  idle time.
- **A scheduled wake refused by the running limit waits 5 minutes** before it is tried again, instead of every pass.
- **Image references are at most 200 characters** in the `runner_image` setting, so they fit the audit row.
