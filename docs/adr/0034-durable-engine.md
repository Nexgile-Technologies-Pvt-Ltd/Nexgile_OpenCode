# 0034. The durable engine under the Runtime is DBOS, a library on PostgreSQL

- Status: Accepted
- Date: 2026-12-25
- Decision: D34
- Decided by: dev223, in AFD-3 (#1355), by four measured tests, as the owner's plan #1351 asks
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1355#issuecomment-8055908605

## Context

A business case can wait five days for a person, and the server is restarted meanwhile. The engine under the Runtime (ADR 0033) has to go on exactly where it stopped and must not do a finished step again.

What the code says today (`8033fda5`):

- `packages/agent-runtime/src/contracts/engine.ts` (AFD-4) is the interface: a program asks for steps by a key, waits for signals and times, and runs branches at the same time. `engineTests` in `packages/agent-runtime/src/testing` hold every engine to it, and only an engine in memory exists.
- `packages/server-core/src/tasks/TaskRunner.ts` keeps runs in files, for one person. `packages/db/src/jobs.ts` runs a job at least once and has no steps. Neither is a base for this.
- The Runtime has a PostgreSQL database of its own (RTM-1), at the customer.

Writing such an engine ourselves is a known way to lose months. Two finished ones fit, and the choice decides what a customer installs.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. DBOS 5.9.0: a library in our process, its state in 15 tables of a PostgreSQL schema | We build two things that the vendor sells: the watch over dead workers, and a page that shows the runs | The customer runs the Runtime and one PostgreSQL. A step is a function in the code | The vendor moves more features into its paid part |
| B. Temporal: server 1.29.3 and TypeScript library 1.28.0 | A server, two more databases (39 and 3 tables) with a schema tool of their own, and workers | A web page for operators, a clock on the server, many large users | The customer keeps a system alive that it does not know. Bun is not officially supported |
| C. An engine of our own | Months | Exactly our interface | Faults that show only after a crash |

The numbers, on 4 processors, 16 GB, Linux, Bun 1.4.5 and PostgreSQL 16.16. The commands, the raw output and every corner case are in the decision record; the trial's code is on the branch `claude/project-thread-mbj87t`.

| Test | DBOS | Temporal |
|---|---|---|
| 200 hard stops in a step: finished steps that ran again | 0 of 16,192 | 0 of 1,342 |
| The same: runs that did not finish or had a wrong result | 0 of 1,472 | 0 of 122 |
| 1,000 waiting runs: memory | 104 MB | 237 MB, and 277 MB for the server |
| The same: database for one run | 1.9 KB | 36.3 KB |
| The same: until all went on, after a deadline that passed while everything was stopped | 1.1 s | 18.6 s |
| Upgrade with 100 open runs | 100 finish with their old steps | 100 finish with their old steps |
| Network without a way out | no question for a name, no packet to outside | the server asks for one name of the vendor, until `TEMPORAL_VERSION_CHECK_DISABLED=1` |
| What a customer runs | the Runtime, one database | the Runtime, a server, three databases |
| Licence of what we use | MIT | MIT |

## Recommendation

A. Both pass the tests that would rule an engine out: stops, upgrade, no internet. The plan says that the one with fewer programs and databases for the customer wins then. DBOS also offers the interface of AFD-4 as it is. Temporal cannot: it runs the program in a sandbox, so a step has to be work with a name that is registered elsewhere, and not a function at the place where it is needed.

## Decision

Accepted on 2026-12-25: **DBOS**, `@dbos-inc/dbos-sdk`, with a fixed version, only behind `DurableEngine`, and only in `packages/agent-runtime/src/engine` (RTM-2). We use the MIT library alone, and nothing of `@dbos-inc/dbos-enterprise`.

The adapter has to do these things, because the trial went wrong without them:

| What | Why |
|---|---|
| A fixed `applicationVersion`, and what changes a program in its name (a release has its digest there) | With the version that the library computes, open runs are not found after an upgrade: all 100 stayed open. With one fixed version and changed code under the same name, all 100 ended as failed |
| Keep the order in which steps of parallel branches begin | The library numbers steps by their order. Without care, 60 of 177 runs failed after 15 stops, because a step was found under another number |
| A lease for each worker in a table, written before it takes work, and `DBOS.recoverWorkflows` for the runs of one whose lease ran out | The library goes on only with the runs of its own worker. In the trial another one took over after 2.6 s |
| `maxRecoveryAttempts` far above 100 | Each restart counts, also while a run waits. A run that waits for weeks would end as failed |
| Check that a result is JSON, and its size | The library also keeps dates, maps and cycles, which no other part of the Runtime could read, and takes 20 MB |
| A deadline far away where the program gives none | A wait without one ends after 60 s |

**What an administrator sees when a run hangs:** the run and its steps in the tables of the engine, and the same in our Console (RTM-8). A run that nobody takes stays `PENDING` there with the version that it waits for. There is no web page of the vendor to install.

## Consequences

- The customer installs the Runtime and one PostgreSQL. A backup of that database holds the open cases too, so both are restored to the same moment.
- **What we lose without Temporal:** a web page for operators that is ready, a clock on the server, a watch over dead workers that is built in, and waiting runs that hold no memory. With DBOS a waiting run needs about 50 KB in the worker. 1,000 runs were measured, more were not.
  *Since #1479 (December 2026):* 20,000 waiting runs of the real program took 659 MB, and a program that started again with them did no new work in its first minute. The library can put a waiting run aside, but only in its paid part. The engine now does it itself, with a mark in its own table (`src/engine/aside.ts`), so a run that waits for longer than a minute holds no memory ([engine.md](../agents/engine.md#runs-that-wait)).
- **The clock:** a deadline is held by the clock of the machine that waits. Five minutes ahead or behind made no difference for a deadline that the run makes itself, which is the only kind the Runtime has. A run that another machine takes over can be early or late by the difference of the two clocks. The machines need one time service.
- A step that was at work when the process stopped is done again, with either engine. So whatever changes something in another system goes through the action gateway and its ledger, never straight from a step.
- A worker that hangs and wakes up can do one step a second time, at the same time as the one that took over. Its late result is dropped, and the ledger keeps the effect single.
  *Since #1491 (December 2026):* it is only the step in which it hung. Before each attempt the engine checks that this worker still holds the run, because it had begun steps that the other worker had finished.
- **What a later change costs:** `src/engine` alone imports the library, so another engine is one adapter that passes `engineTests`. For Temporal every step would also have to become work with a name and data, which touches the interpreter (RTM-3) and the agent step (RTM-4). Open runs cannot be moved: the old engine has to run beside the new one until the last of them is over.

## Issues this unblocks

RTM-2 (#1368), and through it RTM-3, RTM-8 and OPS-1.

## Until accepted

Nothing waits: the choice is made. All other issues use the engine in memory of AFD-4 until RTM-2 is on `main`.

## How to revisit

With a new record, and with the same four tests (`./run-all.sh` on the branch above). Look again when one of these happens: the MIT licence of the library changes, or a function that we call moves into its paid part; or test 1 of RTM-2, which runs again for each release, finds a finished step that ran twice.
