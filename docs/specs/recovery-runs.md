# Long recovery runs

The agent writes the documents of a product that has none from its code ([reverse-engineering.md](reverse-engineering.md)):
in the chat, one area at a time, with you beside it. A product with thousands of files takes many such areas. A **long
recovery run** (RPO-7) plans all of them at once, with what they may cost, so that the agent can work through them without
somebody who says "continue". Nothing it makes becomes part of your documents by itself: everything is a proposal that a
person accepts.

> The plan, its areas and the states of a run are there (RPO-7.1, #979), for programs that use the routes below. The work on
> the areas (RPO-7.2, #980) and the page of a run (RPO-7.3, #981) follow.

## Who

| | |
| --- | --- |
| Reads runs and their areas | everyone who reads the project's documents |
| Plans a run, starts, pauses, continues and stops it, changes its areas | Editors and above |
| Says what a run may cost | the project's owners and admins |

A project has **one run at a time** that has not ended.

## The plan

The plan is made from the head of each connected repository's default branch, with the rules of the
[code coverage](design-documents.md#code-coverage): what counts as code there is planned here, and the numbers are the same.
Every code file is in **exactly one area**, or the plan says why it is in none:

| Left out because | |
| --- | --- |
| it is a test | tests and what belongs to them: folders such as `tests/` and `__tests__/`, names such as `invoice.test.ts` and `InvoiceTest.java`. `withTests` plans them too |
| a document describes it | a code link of a live document names the file or a folder above it. `withCovered` plans them again |
| the plan is full | a run has at most 2,000 areas; make them larger, or run some repositories first |

For each reason the plan names the ten folders with the most of these files. A repository that cannot be read is in the plan
with the reason and without areas; only when none can be read, the run fails. While a host still lists the files of a large
repository, the plan waits for it. An imported database is planned like any other repository.

**An area** is a folder with everything below it, with at most as many files as you choose (100; 20 to 300). A larger folder is
divided into its folders and its own files. Small neighbours are put together, because an area costs something however few
files it has. An area has the name of its largest folder until you give it another one.

You can change the plan as long as an area **has not started**, also while the run is going on: its name, its place in the
order, leave it out (with a reason) or take it back, divide it between its folders, or put two areas of one repository
together (at most 300 files). Dividing and putting together never lose a file. An area that failed can be taken back; its
tries are then counted again. If somebody else changed the area meanwhile, you are told so and nothing is written.

## What it costs

A run starts only when an owner or admin of the project has said what it may cost: 1 to 10,000 US dollars. The amount can be
changed while the run goes on, but not to less than what is spent.

The estimate is a range for the whole run, with what is spent in it, and says what it rests on:

- **assumed**, until three areas have ended: 0.01 to 0.05 US dollars a file, and at least 0.10 to 0.50 an area;
- **measured** after that: what a file cost in the areas that ended, tries that failed included. The range is wide when
  the areas differ much from each other and becomes narrower with each one that ends.

## States

| State | |
| --- | --- |
| planning | the areas are being listed |
| planned | the plan is there; nobody started the run |
| running | |
| paused | by a person, or by the run itself: the budget is spent, the day's limit is reached, several areas failed one after another, or the agent cannot work |
| done, stopped, failed | ended |

An area waits, is worked on, is done, failed, or is left out. When a run has ended, each area that is done says **how many of
its files changed** since the run read them: changed, new or gone. Nothing is said when the host cannot tell.

## For programs

Below `/api/v1/orgs/:orgId/spec-projects/:projectId/recovery-runs`
(`packages/platform-client/src/schemas/specs-recovery.ts`):

| Route | |
| --- | --- |
| `GET /`, `POST /` | the newest 50 runs; plan a run (201, `Idempotency-Key`) |
| `GET /:runId`, `GET /:runId/areas?state=&repositoryId=&after=&limit=` | one run; its areas in their order, at most 200 an answer |
| `PUT /:runId/budget` | what it may cost |
| `POST /:runId/start`, `/pause`, `/continue`, `/stop` | |
| `PATCH /:runId/areas/:areaId`, `POST …/split`, `POST …/merge` | change an area; `version` is the one you read |

What does not fit the state is a 409 `conflict` with `details.reason`, one of `RECOVERY_REFUSALS`: `recovery_active` names
the run that goes on. An area that changed meanwhile is a 409 `version_conflict`. Without an AI connection a run does not start (409
`agent_not_ready`). Limits: [limits.md](../cloud/limits.md).

With the kill switch `specs.recovery_runs` off, runs can be read and nothing can be changed. Log lines and the audit log hold
ids, codes and counts, never a path, a name or a reason.
