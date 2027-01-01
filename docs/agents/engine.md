# The durable engine

A run can take weeks: it waits for an approval, for an answer or for a day in the calendar. Meanwhile the process is restarted, the machine loses its power, the database is away for a minute, and a new version of the Runtime comes. The durable engine lets the run go on from where it was. This page says what it promises, what an operator sees, and what a developer has to keep to.

The interface is `DurableEngine` in `packages/agent-runtime/src/contracts/engine.ts`. The engine is `PostgresEngine` in `packages/agent-runtime/src/engine`, on the library DBOS Transact, which is chosen in [ADR 0034](../adr/0034-durable-engine.md). No other folder may import the library (`scripts/ci/agent-packages-scope.ts`). The engine needs PostgreSQL and nothing else: no server of its own and no service of the library's maker.

## What it promises

| What happens | What the run does |
| --- | --- |
| The process stops in the middle of a step | Another process, or the same one after its start, does **this step** again. A step that ended is never done again |
| The process stops while the run waits | The run waits on. A deadline that passed meanwhile counts at once |
| The database is away, has no connection left, has a full disk, or became a read-only copy | Steps that are at work end, and their results are written once it lets the engine write again. Nothing fails because of it. The same holds for the object store |
| A connection to the database dies and nobody says so, for example because a firewall forgot it | The engine asks the server about it after 10 seconds, gives it up and goes on with another one. [More](database.md#when-something-is-wrong) |
| A step cannot do its work now, because something that it needs is away: the object store, a key service, the database for a question of its own | The attempt does not count. The step tries again after half a second, then 1, 2, 4 and so on up to 30 seconds, for as long as it takes. A cancel ends that, and an operator sees the run with `step_fails` |
| Two processes hold the same run, because one was taken for dead | Only one of them can write. The other one begins no step any more, and stops |
| A signal comes twice, too early, or after the run ended | It counts once (by its id), waits for the run, or is answered with `run_over` |
| Several steps wait for the same thing, such as one approval | Each of them gets the signal once (`as`), also one that begins to wait after another one had it |
| The clock of the machine jumps | No deadline is over for it, because the program gives the engine [one time](runtime.md#one-time-for-all-runtimes) that no clock moves alone. `ctx.now()` never goes back within a run. Waits look at the time again every second. When the clock is set back, the queues of the library plan their next look again |
| A step ignores its time limit | The step counts as failed. What it answers later is dropped and noted |

So an action in a business system can be asked for twice: once before the stop and once after it. The gateway and its ledger see to it that it happens once (`idempotencyKey`), not the engine.

## Workers

Every process that opens the engine is a worker. Workers share the runs without a leader:

- A worker counts up its beat in the table `workers` every 2 seconds. One whose beat stands still for 10 seconds is gone, and another one takes its runs. Beats are compared, not times, so a wrong clock makes nobody dead. The beat has a connection of its own among those of the worker, and waits for nothing else that the worker does: one that has just taken over 20,000 runs is as punctual as one without work.
- A worker that is asked to end (`close({ graceMs })`) begins no step, lets those at work end within `graceMs`, and gives its runs to the others at once. It does not wait for a database that is away then: what it could not write is no failure, and the next worker begins that step again.
- A single worker takes its old runs back after a restart, once its old beat stood still for 10 seconds.
- A step during which the process stopped 50 times fails, because it may be the step that stops the process. The work of a step hears how often it was (`interrupted`), because what costs something each time has to count it, such as a [call of a model](agent-step.md#limits).
- A worker that hangs and wakes up can still be in the middle of a step while another one does the same step. What the first one brings is dropped. It begins no other step of this run: before each attempt it asks the database whether it still holds the run, in the statement that notes the attempt. One moment stays: it has asked, and hangs before the first line of the step's work. Then it does this one step when it wakes up, although the other one is through with it.
- A deadline is compared with the clock that the engine was given. In the program it is [one time for all](runtime.md#one-time-for-all-runtimes). Whoever uses the engine without the program, on several machines, needs one time service for them.

## Runs that wait

A run that did nothing but wait for a minute leaves the memory, unless its deadline comes within the next minute. It then costs its rows in the database and nothing else, whether it waits for an hour or for sixty days:

- No worker holds it. In the library's table its holder is `put-aside`, and its open waits have the mark `aside`.
- A signal brings it back at once, through the worker that takes the signal. Beside that, each worker looks once a second for runs whose signal came or whose deadline is over, at most 200 at a time. Whichever worker finds a run first goes on with it from its history, as after a restart. The way back takes up to about a second.
- A worker that starts, or that takes over from one that is gone, takes in only what is at work and what has waited for less than a minute.
- For an operator nothing changes: `openRuns()` shows the run with its waits and without trouble. Its `workerId` is null.
- A program must do everything that takes time in steps. Work outside of them, beside a branch that waits, would be cut off after a minute.
- An older version of the Runtime, from before this was there, takes such runs into its memory, as it does with all others. So the way back to it is open.

## Runs that hold much

A run holds the results of its steps until it ends, and all runs of a program share one memory. So together they may hold 150 MB, counted as the JSON that is kept. In the memory that is two to three times as much. With more, some runs wait outside of the memory and come in when there is room:

- They come in the order in which they began. The oldest one always has its room, whatever it holds, so there is always one that comes to its end.
- A run leaves between two steps: what is at work is finished and kept first. It goes on from its history, as after a restart, and does nothing twice.
- Runs that do nothing but wait for a person, for a time or for a system that is away leave first.
- A run that holds less than 250 KB never leaves and never waits for this.
- After a restart they come in by the same rule, so a program that was ended because its memory was full does not fill it again at once.
- The time of a run goes on while it waits, as in every other wait. A run that waits here belongs to this worker, and `openRuns()` shows it without trouble. The log says `runs_wait_for_room`.

An answer takes many times its size while it is read, checked and kept. So three answers of 1 MB or more are in the memory at the same time. A step that only reads and finds that its answer is the fourth one lets go of it, and **asks the system once more** when there is room. That is no failure and takes nothing from its attempts, and its time begins anew. An action is never done twice for this: it takes its answer as it comes.

## Many runs at once

Somebody hands in thousands of cases in one minute, and nobody else may notice much of it. All of these runs are taken and begin soon, and where there is not enough for all of them, **each workflow of each area has its turns**. A thousand runs of one workflow share the turns of this one, and a run of another one has the next turn, however many were there before it:

- **Beginning.** One program has up to 1,000 runs in its memory, and fewer when they hold much. Then no new one begins there. The others wait in the database in the order in which they came, and have the state `queued`. 20 runs of each workflow always find room, however many others there are, and begin at once. What has waited for five seconds, any other program takes that has room.
- **Memory.** While there is no room for new runs, one that only waits leaves the memory after five seconds in place of a minute. Bun frees what nobody needs any more when its memory has doubled, and does not ask how much the container has. So the Runtime looks once a second, and frees it when less than a third of the container is left.
- **Connections to the database.** The engine has ten, and the Runtime has those of [`database.connections`](runtime.md). One that is free goes to whoever holds the fewest, and then to whoever had none for the longest time. Pages and other requests of an area have turns of their own, beside its runs.
- **Questions to models.** One program has at most 400 on their way at the same time. The others wait here, and their time begins with their turn, so a long line says nothing about the model. A tenth of the places is for workflows that have fewer than five questions on their way, so these do not wait either. What the program asks elsewhere does not stand in this line: `BUN_CONFIG_MAX_HTTP_REQUESTS`, which is 2,048 in the image, says how many requests Bun sends at once. Without it there are 256, and 200 of them for questions.
- **Calls to one system**, where a connection says how many it takes at the same time or in a second.
- **Large answers and files**, of which only a few are in the memory at the same time.
- **Looking at texts.** Every text that comes in is [looked at](content-checks.md), which takes about 25 ms for ten pages. All of this work shares one piece of 10 ms at a time, and everything else goes on between two pieces.

What one workflow waits for goes in the order in which it came. The [tries of a draft](try-a-draft.md) in an area share their turns too, so they do not hold up its real work. [Measured](sizing.md#bad-days): with 5,000 cases in 50 seconds, a run of another workflow had done its first step after 1.2 seconds. It was one second when nothing else was going on.

## Versions

A run keeps the name of its program, such as `workflow@2`. The part after `@` is the version of the program's steps:

- A change that gives an open run other steps, another order of waits or another meaning of a result gets a new name. The old program stays registered as long as open runs use it. `openRuns()` names them.
- A step more, or a step with another name, in a new program does not disturb runs of the old one, because steps are found by their name (`key`) and not by their number.
- What a step has saved is read again by every later version. A field that a new version saves is missing in the runs that an older one began, so the code that reads it needs a default. [`upgrade.test.ts`](../../infra/agent-runtime/__tests__/upgrade.test.ts) finds it when one is forgotten: it takes 100 open cases from an older image to the new one, and one case at each place at which a run can wait. A new kind of step, or a new way to wait, gets its place in [`every-kind/package.ts`](../../infra/agent-runtime/every-kind/package.ts).
- Two versions can work beside each other for as long as you like, and any worker can get any run. One that does not know the program of a run says so once (`program_missing`) and puts the run into a queue of that program. A worker that knows it takes it from there within a second or so.
- A run whose program no worker knows waits in that queue. It goes on by itself when such a worker comes, and it can be canceled.
- A program that knows the run and cannot go on with it calls `standStill`: the run uses a release that only another version of the Runtime can read, or a release whose file is missing. The run keeps its steps, its waits and the signals that come. Whichever worker looks first tries it again, after 1, 2, 4 seconds and so on, at the end once in about eight and a half minutes, and a worker that starts tries all of them at once. It can be canceled.

## For the operator

| Question | Function | Answer |
| --- | --- | --- |
| Which runs are open, and which of them hang? | `openRuns({ onlyTrouble })` | Each run with its steps at work, its waits and its `trouble` |
| Which runs failed, and where? | `failedRuns()` | The step and the message |
| Can this step be tried again? | `retryStep({ runId, step, by, reason })` | The step gets its attempts once more, and the run goes on after it. Before that the run writes the person and the reason into its record as `step.retried`, and that the step and those around it are at work again (`onRetry`), and the engine keeps the reason no longer. When the record does not take it, nothing runs again and the run has failed at this step once more |

Over HTTP, for one area each: `GET /api/v1/areas/{area}/runs/in-trouble`, and `POST /api/v1/areas/{area}/runs/{run}/retry-step` with `{ step, reason }` for a person with the role operator.

For many at once there are `GET /api/v1/areas/{area}/runs/failed` and `POST /api/v1/areas/{area}/runs/retry-steps` with `{ runs, reason }`, behind the page for [many failed runs](console.md#many-failed-runs-at-once). The first puts the runs together that failed at the same step with the same code, the second lets up to 200 go on and says of each what became of it. `standOf(runIds)` is what it asks the engine: how each of many runs stands, and at which step it failed, in one look.

`GET /api/v1/areas/{area}/runs/{run}` says from where a run that failed can go on: `goesOnFrom` has the `step` to name, and in `after` the run that this step has started, while that one is not done. Without a step that can run again it is null. `isSettled` is false for a moment after a run has failed and after its step was let run again: ask again soon. The page of the run in the [Console](console.md#trying-a-failed-step-again) has a button for it. A refusal (409) names its `reason`:

| `reason` | Means |
| --- | --- |
| `not_failed` | The run did not fail at this step, somebody else was faster, or the engine has forgotten it |
| `run_inside` | The step reads how the run that it has started ended, and that one is not done. Let that one go on first |
| `overdue` | The time that the workflow gives a run is over. Start a new one |
| `data_deleted` | The [personal data of its case, or its record](record.md), was deleted. The engine keeps what it knew a little longer, but the run never goes on |

| `trouble` | Means | What to do |
| --- | --- | --- |
| `program_missing` | No worker has the program of this run, or none can read its release, because a newer version of the Runtime installed it | Start the version of the Runtime that has it |
| `release_missing` | The release of the run cannot be opened: its file is gone or is another one, and `error` says which | [Install the same file again](restore.md#the-object-store-is-another-one) |
| `no_worker` | Nobody holds the run | Nothing for 10 seconds. After that: start a worker |
| `step_fails` | A step failed at least once, or what it needs is away, and it is tried again | Read `error` |
| `step_is_slow` | A step is at work for more than 10 minutes | Look at the system that it calls |

The Runtime as a program ([runtime.md](runtime.md)) opens the engine after the database, names it at `/health/ready`, and hands its runs over at the stop. What the engine notices is in the log, with ids, codes and times, and never a value of a run:

| Line of the log | Means |
| --- | --- |
| `runs_taken_over` | A worker is gone (`from`), and its `runs` go on here |
| `run_has_no_program` | This program got a run of another version and gave it back. During an update that is usual, and a program of that version goes on with it. When there is none, the run waits: see `program_missing` above. With `why`: it is the release of the run that this version cannot read |
| `run_has_no_release` | The release of a run that was on its way cannot be opened, and `why` says the reason. The run stands still: see `release_missing` above. It is said once for each run |
| `engine_waits_for_the_database` | It is away or refuses. `why` says it in words, such as "its disk is full", and `code` is what the database said. At most one line in ten seconds. The runs go on by themselves when it is back |
| `engine_waits_for_the_object_store` | The same for the [object store](runtime.md#the-object-store). `objectStore` says why |
| `run_goes_on_later` | The database refused what the engine writes down for this run, for a reason that is none of the run, such as an error inside the database (`code`). The run goes on by itself after some seconds, with what is written. Does the line come again and again, then look at the log of the database |
| `runs_wait_for_room` | So many large `runs` wait until there is room for them in the memory ([above](#runs-that-hold-much)). They go on by themselves. At most one line in ten minutes. Does it come every day, then look at [what your runs hold](interpreter.md#how-much-a-run-may-hold) |
| `late_result_dropped` | A step answered after its time limit, `lateByMs` too late |
| `engine_says` | The library wrote a line. Only texts that cannot quote a value are shown |

## What it keeps

Two schemas in the [Runtime's database](database.md), beside the tables of the areas. The program's login may read and write their rows, and only the owner's login changes the tables.

| Schema | Holds | How long rows stay |
| --- | --- | --- |
| `agent_engine` (`migrations/0005_engine.sql`, `0010_retries_recorded.sql`, `0046_aside.sql`, `0052_steps_that_wait.sql`, `0066_key_in_use.sql`) | `workers`, with the names of the `encryptionKeys` that each program has; for each run its `steps` with their attempts, `waits`, `signals`, `cancels` and `retries` | `workers`: until the worker is gone. The others: until `forget(runId)` |
| `agent_engine_dbos` (made by `migrateEngine`) | The library's own tables: each run with its input, the result of each step, its output | Until `forget(runId)` |

- Results and signals up to 64 KB stand in these tables, larger ones in the object store under `_engine/<run>/<sha256>`. So the tables hold what the run read and wrote, also personal data. Whoever deletes a run calls `forget(runId)`.
- These tables have no area. The engine knows a run by its id only, and no page and no interface reads them without checking the area of the run first.
- The owner's login runs `migrateStore` first and `migrateEngine` second. Two programs may do it at the same moment.
- A copy of the database holds the open runs too. After a restore the steps since that moment are done again, and the actions among them wait for an operator: [restore.md](restore.md).

## Limits

- One process has one engine, because the library has one for each process. A test that starts two programs in one process gives the second one other `parts`.
- In the first minute of its wait a run is in memory. 1,000 such runs took 212 MB while they began and 148 MB after a restart, the whole process counted. A run with 10,000 steps did them, ten at once, in 4.7 seconds, and went on 1.2 seconds after a restart (4 processors, PostgreSQL on the same machine).
- Measured with 200 hard stops: 440 runs with 22,000 steps, 791 of them interrupted and done again, no finished step ran twice. With a PostgreSQL that was stopped hard and away for 60 seconds: 20 runs with 800 steps, all ended 5 seconds after it was back, and no step ran twice.
- A cancel that another process asked for ends a waiting run after at most about a second.
- After an outage, the library tries again after 1 second, then 2, 4 and so on up to 60. So a run can go on up to a minute after the database is back. `start`, `signal` and `status` wait for the database in the same way.
- The library's service "Conductor", its automatic upgrade, its sharding and its external stores need a licence of its maker. The engine uses none of them.

## Tests

```sh
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres bun run test:platform agent-runtime/src/engine

# By hand: 200 hard stops, a database that is away for a minute, 10,000 waiting runs
cd packages/agent-runtime
ENGINE_STOPS=200 ENGINE_AWAY_MS=60000 bun test ./src/engine/__tests__/stops.integration.ts
ENGINE_WAITING=10000 bun test ./src/engine/__tests__/waiting.integration.ts
# 100 hard stops while runs leave the memory and come back
ENGINE_STOPS=100 bun test ./src/engine/__tests__/aside-stops.integration.ts
```
