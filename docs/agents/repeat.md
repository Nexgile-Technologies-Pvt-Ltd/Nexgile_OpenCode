# Repeat a run

A run went wrong in the middle, or somebody wants to see what it does today. An operator repeats it **from one of its steps**: a new run in the
same case, which has the results of the steps before and goes on from there. What was booked already is not booked a second time (FLW-10, #2071).

It is there when the settings name `flows` in [`features`](runtime.md#new-parts-of-an-area) of the area.

## Three ways to go on

| You want | Do |
| --- | --- |
| The step that failed, once more, in the same run | [Let it go again](engine.md#for-the-operator). The run goes on from there |
| The run again from a step, also one that went well, or with other values, or with the release of today | Repeat it. The old run stays as it is, and both name each other |
| That a run which failed is tried again by itself, after a pause | [Say it for its start](tries.md) |
| Many runs of a time in which the agent was wrong | [Look at them again](rechecks.md), several people together, and repeat those that need it |
| All of it, as if it had come in new | Start a new run with the same input ([starts](starts.md)). It is other work, with other bookings |

## In the Console

An operator sees this for each step that a run has done ([console](console.md#repeating-a-run-from-a-step)):

- **Beside the picture of a run**, the card "Repeat" with the ways to go on from the chosen step, and below what went into an action the button
  "Look in the system". Where the area [makes tests of its cases](case-tests.md), the card has a third way: the case goes to Studio with
  made-up data in the place of people, and the workflow is tried with it there.
- **In the list of steps**, "Repeat from here" at the end of each line.
- **Beside two runs**, "Do it again from here", with a switch that keeps the answer of the lookup before the step or asks for it again.

Each of them opens a page that says everything before anybody decides: which results stay, what is done again and how each action of the old run
stands, the values of the step, the release. Nothing has begun until somebody writes why and presses "Repeat from …".

## What the new run takes over

Every step that ended in the old run and does not come after the chosen one, also in branches and loops. It has their results, their
[observations](observations.md) and the time at which the first run began, and does none of them again. The record of the new run begins with who
repeated it, from where and why (`run.repeated`), and names the steps that it took over (`steps.taken`). The record of the old one gets
`run.repeated` too.

A program that named [an address](programs.md#an-address-in-the-start-of-a-run) when it started the old run is called for the new one too, and `firstRun` says which
run it had started. So it hears that a case which had failed went well after all.

- **In a loop**, the chosen round is done again and the rounds before it are taken over. Items of a list that ran beside it and ended are
  taken over too.
- **A step that was done only because another one failed**, such as a message to a person in `on_failure`: the new run begins with the step that
  failed. The answer says so before anybody decides (`isEarlier`).
- **A step in a run that another run has started**: the outermost run is repeated, and it goes in again to this step.
- **What the workflow [keeps for the next run](kept-values.md)** is what the old run found when it began.

## What is done again

From the chosen step on, everything. Before you decide, the look lists what of it touches a system or a person, and how each action of the
old run stands in the ledger.

- **An action** goes out with the key that it had. The [ledger](gateway.md) knows whether it has happened: then the new run gets what came out of
  it, and nothing is sent. Its record says "had been done already and was not done a second time". Is nobody sure whether it happened, the Runtime looks into the system first, as always, and asks a person when it
  cannot find out. With *other values* under the same key the gateway refuses the action (`key_reused`): what was booked with 480 is not
  corrected by a second booking with 500.
- **An approval** is asked again. Whoever started one of the runs, or repeats it, cannot give it. A no of the old run holds until somebody says
  yes in the new one.
- **Limits, budgets, stops, content checks and the line of its start** hold as for every new run.

## Rules

- Only the role **operator**, only as a person and not with a key, and only with a reason.
- Only a run that is over. While a repeat goes on, nobody can start another one of the same work.
- An old run that was repeated does not go on any more: "let it go again" and "all failed runs" leave it out (`repeated`).
- When somebody has said that [nothing is left to do](stops.md#nothing-is-left-to-do-here) in the old run, the page warns first: what was done by hand since then comes once more. "Let it go again" is
  refused then (`settled`).
- No tries of a draft, no conversations and no runs of agents of another kit.
- Nobody repeats a run whose personal data was deleted.
- A repeat takes over no result that [left the record](record.md#what-a-system-does-not-allow-to-keep), because its system does not allow to keep it
  (`results_left`). The answer names the step. Repeat from that step or from an earlier one, and it is asked anew.
- **In the name of a person**: it is repeated with the same release and the same values only. That person asked for exactly this.

## Which release

The one of the old run, as long as it is installed. Or the active one of today, when it does the same before the chosen step: same steps, same
rules, same agents, same time zone. Else the look names the first step that is not the same, and the way with the active release is closed.
Whatever is another one *after* the chosen step is what you want to try.

## Over HTTP

| | |
| --- | --- |
| `GET /api/v1/areas/{area}/runs/{run}/repeat?step=book` | What would happen: `taken`, `again` with the actions of the old run, `releases`, the form for other values, and `whyNot`. Changes nothing |
| `POST /api/v1/areas/{area}/runs/{run}/repeat` | `{ step, reason }`, and when wanted `release` (a digest of the look) and `input` (all values of the step). With an `Idempotency-Key` the same request starts one run |
| `POST /api/v1/areas/{area}/actions/{action}/look` | Asks the system now whether this action shows there: `happened`, `not_happened` or `unclear`. The answer goes into the ledger |

A refusal is 409 with `details.reason`, such as `run_open`, `repeat_open`, `steps_differ` or `release_retired`, and a sentence that says what to do.
`openapi.json` has all of them.

## In the database

`runs.repeats_run_id`, `repeats_from`, `origin_run_id` and `origin_at` say which run it repeats, from which step, and which run was the first one.
`run_steps.taken_from` says which run has done a step ([database](database.md)). Its input and output stay there and are not copied, so
the data of the case is deleted in one place.
