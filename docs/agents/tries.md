# A run that failed is tried again as a whole

The nightly run failed at 02:10 because the bank was away. At 03:00 it would have worked. With this, the Runtime begins it again by itself: a few times, with a pause, and never in a way that does something twice. The operators hear of it only when the last try has failed too (STP-5, #2173).

It belongs to the part [`schedules`](schedules.md) of the area. This is not the retry of one step (`retry` in its file), which works inside of a run and within minutes. Here the run is over, and a new one takes its place.

## Who says it

| Where | How |
| --- | --- |
| **The package**, for a start of the kind `schedule`, `event` or `app` | [`try_again`](package-format.md) of the start |
| **An administrator**, for a schedule | On the page of [the schedule](schedules.md#change-one-or-make-a-new-one), under "When it fails, try again". It holds in place of what the package says, and 0 is never |
| **A program or a person**, for one start | [`tryAgain`](starts.md#a-person-or-a-program-over-the-api) in the request |

```yaml
# workflows/refund.yaml
safe_again: from_failed_step        # see "How a try begins"
triggers:
  - id: nightly
    kind: schedule
    cron: "0 2 * * *"
    try_again: { times: 3, pause: 30m, longer: true, not_after: "06:00", errors: [system_away, time_up] }
```

| Package | Setting and request | Means |
| --- | --- | --- |
| `times` | `times` | How often after the first run: 1 to 10 in a package, 0 to 10 elsewhere |
| `pause` | `pause` | From the end of a run that failed to the next try: between 10 seconds and 24 hours, 30 minutes when nothing is said |
| `longer` | `longer` | Each pause is twice as long as the one before, up to a day |
| `not_after` | `notAfter` | No try begins later. `"06:00"` is the next time after the planned one that a clock in the zone of the schedule shows it. `"4h"` counts from the planned time |
| `errors` | `errors` | Which failures: `system_away`, `time_up`, or `any`. The first two when nothing is said |
| `tell_each` | `tellEach` | The operators hear of each try that failed |
| `safe_again` of the workflow | `begins` | How a try begins |

A series goes by what was said when its first run began. Whoever changes the schedule changes the next night.

## How a try begins

A try is **the same work** as the first run: the same release, input, starter and case, and the keys of its actions. The [ledger](gateway.md) finds what was done already, whichever run did it, and [nothing goes out a second time](repeat.md#what-is-done-again). Whether it may begin by itself depends on what the runs before it have changed outside:

| | Nothing was changed yet | Something was changed already |
| --- | --- | --- |
| The package says nothing (`unchanged`) | From the beginning | **A person is asked**, and none begins by itself |
| `safe_again: from_failed_step` | From the step that failed | From the step that failed, with the results of the steps before |
| `safe_again: from_start` | From the beginning | From the beginning |

- What an action has taken back again does not count as changed.
- **When nobody knows whether an action happened**, no try begins, whatever the package says. A person looks in the system first.
- An area can say `unchanged` where the package says more. It cannot say more than the package.
- When the results of the steps before are not there any more, because [the terms of a system](ready-connections.md#what-may-not-be-kept) do not allow to keep them, a try begins at the beginning. When something was changed already, a person is asked.
- `from_start` is for work where each step can be asked again: it reads anew, and an approval is asked anew. What the workflow [keeps for the next run](kept-values.md) is counted once.

## Which failures

| Kind | For example | Tried again |
| --- | --- | --- |
| A system was away | A system, a model or a service of ours gave no answer, or had no room | With `system_away` or `any` |
| The time was up | The deadline of a step or of the run | With `time_up` or `any` |
| Something else | A system said no to a value, a step has a mistake | With `any` |
| A refusal | [A rule](policies.md), an approval that was not given, [content](content-rules.md), [a text about another topic or without sense](only-these-topics.md), a limit, [a stop](stops.md) | **Never** |
| Canceled | A person has ended it | Never |

The kind is that of the step that failed by itself, also when it stands in a list, in a branch or in a run that this run has started. When several items of a list failed, the one that is least likely to go better counts: when one was refused and another one's system was away, the run counts as refused.

## What holds a try up

Everything that is asked before a run begins is asked before a try: the rules, [the limits](budgets.md), the content checks, the rights of whoever started it, and the line of its start.

- **A stop**, or a schedule that somebody has paused: the try waits. When it is lifted after `not_after`, none begins any more.
- **The access key was taken back, or the person has left**: no try, because it would have more rights than they have.
- **The release was retired or revoked**: no try. A newer release that is active changes nothing: a try is that of the first run.
- **The Runtime was off**: the try begins when it is back, once, when it is not too late then.
- **The next planned time comes while tries are open**: the schedule does what [`whileRunning`](schedules.md#change-one-or-make-a-new-one) says. A series that waits for its next try counts as one that still runs.
- **An operator lets the failed run go on**, or [repeats it by hand](repeat.md): the try that waits does not begin. The repeated run stands in the same series, and from there on people look after it. What becomes of the run is the end of the series, also when it was the last try: it counts as done when it ends well now.

## Who hears of it, and when

Nobody, while a try is left. When the last one has failed, or none can begin any more, there is one entry on the page Problems (`tries.over`) with the time and the reason of every try, and one [alert](alerts.md) (`tries_over`). When a person has to go on, the entry is `tries.asks`. Both go away when somebody repeats the run or lets it go on. The list "Runs that failed in the last 24 hours" on that page leaves out a run that was tried again, and one whose next try has a time: when the third try goes well at night, nobody finds anything there in the morning.

An area without an alert of this kind has one of ours: an email to its operators. As soon as it has its own, that one counts alone.

## In the Console

**When it fails, try again** is a part of the form of a schedule. An administrator changes there what the package says, without a new release. The ways to begin that the package does not allow cannot be chosen.

The history of a schedule shows the tries of one planned time together, each with its reason and the way to its run, and how all of them ended. When a person has to go on, **Go on from the step** leads there. Below stands which tries are open and when the next one comes. An operator or an administrator can press **Try now** and **Stop the tries**. Whoever stops them says why. A run that works at this moment goes on. The page of each run shows the same tries and the same buttons.

## Over HTTP

| | |
| --- | --- |
| `GET /api/v1/areas/{area}/runs/{run}/tries` | The series of this run, whichever try it is: its `state` (`runs`, `waits`, `done`, `over`, `asks`, `stopped`), `why`, each try, `next` and the times that would come after it. `null` when it is not tried again |
| `POST …/tries/now` | The next try begins now. 409 with `not_waiting`, `held`, or why it cannot |
| `POST …/tries/stop` | `{ reason }`. No try comes any more |

The history of a schedule (`schedules.history`) has the series of each start, and those that are `open`. Both runs have `run.tried_again` in their [record](record.md), and the area has `tries.begun` and `tries.stopped` when a person pressed a button. A program that asked to be [called when its run is over](starts.md#to-hear-when-the-run-is-over) is called for each try.

## For whoever runs the Runtime

`run_series` has a row for each first run that is tried again, `run_tries` one for each run of it. They are [kept for 400 days](database.md). Each round of the clock looks at the runs that have ended and at the tries that are due. Several programs can do it at the same moment: whoever holds the row begins the try, and the row, the run and its place in the line are written in one transaction.

Measured on 30 December 2026: 60 tries of 20 schedules began less than 5 seconds after their time. 200 runs that failed at random places were tried again about 400 times, and in the books of the made-up finance system everything stands once. The same with two programs that were killed 50 times while they worked, and with a database that was away for 30 seconds.
