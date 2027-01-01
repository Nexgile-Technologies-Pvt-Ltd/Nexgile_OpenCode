# Limits of a scheduled task

Every [scheduled task](scheduled-tasks.md) has limits of its own (AUT-5, #2352): what one run may cost, how often it runs in an hour and in a
day, what it may cost in a month, and how many of its runs work at the same time. So a monitor that sends 500 alarms in a night
starts a few runs, not 500, and a task that nobody looks at does not use up the budget of everybody.

They hold for every start: its schedule, **Run now**, a [message to its address](start-a-task.md), an event of GitHub and a wake link. They hold
in the desktop app too, for the tasks of a computer. The [budgets in money](budgets.md) of a person and of the organisation hold besides: whichever
is reached first.

## On the task's page

Under **At most** stand the limits, what the task used so far in this hour, today and this month, and what was skipped. When a limit
holds back a start now, a red line says which one, and when there is room again.

| Limit | What it does |
| --- | --- |
| One run | A run ends with the step of the agent that reaches this cost: the request that reached it is paid, so its calls end first and its report counts, and no other request is made: the workspace asks before each one leaves whether there is money for it (the desktop app breaks off the one that is on its way). That one step may take it above. An owner can give a run that stopped more, in its thread or chat |
| Runs in an hour, runs in a day | A start above it is skipped, or waits until there is room, as **A start while it is full** says |
| A month | When the runs of this month have cost this much, nothing starts until the first of the next month. A run may cost at most what is left |
| Runs at once | A start above it waits until a run ends. A scheduled time is skipped, because the next one comes anyway |
| Switches itself off after | So many starts in a row that were skipped, or so many runs in a row that failed. Its owner gets a message, and switches it on again when it is repaired |

- An empty field is no limit. `0` means that nothing starts.
- An hour and a day are those of the clock, in the [time zone of the workspace](scheduled-tasks.md#the-workspaces-time-zone): at the full hour and at
  midnight there is room again.
- **Only the owner of the workspace** changes them, raises them and gives a run more. Everybody who sees the task sees them. An agent changes
  them neither: a run that edits `automations.json` cannot give itself more.
- **Raise for today** makes room for one busy day: more runs, or more of the month's money, until midnight. Then the limits hold again by
  themselves.
- What was skipped does not start by itself later. A message to the address of the task stays under **What came in** with the reason,
  and can be started from there.

### Without a word of yours

A new task gets these limits, and never less than half as much again as its own schedule needs:

| | One run | Hour | Day | Month | At once | Off after |
| --- | --- | --- | --- | --- | --- | --- |
| Started by its schedule and by people | 5 US dollars | 12 | 50 | 100 US dollars | 3 | 20 |
| Started from outside too | 2 US dollars | 6 | 20 | 60 US dollars | 2 | 100 |

A task that was there before there were limits goes on as it did: it gets at least three times what it used at its busiest, and
does not switch itself off. Its page says once what it used last month, and which limits it has now. Automations that something in the
workspace starts, such as a label, have no limits until somebody sets one.

### What it cannot hold

- **A model without a known price.** What it costs is not known, so the limits in US dollars do not hold it. The page says so. The
  limits of runs do.
- **Somebody who deletes the file with the numbers.** When it cannot be read, a task with a limit in money does not start, and says why.
  When it is gone, the count begins again.

## Who hears of it

The owner of the workspace gets a notification and an email when a limit skips starts, once a day for each task, and each time
a task switches itself off ([notifications](notifications.md)). The desktop app shows a notification of the system.
The [audit log](audit-log.md) has who changed which limit to what (`workspace.task_limits_changed`), and when a task switched itself off
(`workspace.task_switched_off`).

## In `automations.json`

The limits that somebody chose stand with the task. What is missing comes from the table above, and `null` is no limit:

```json
{
  "name": "Look into an alarm",
  "cron": "0 8 * * 1",
  "limits": { "runUsd": 2, "perHour": 6, "perDay": 20, "monthUsd": 60, "atOnce": 2, "offAfter": 100, "whenFull": "skip" },
  "actions": [{ "type": "prompt", "prompt": "Look into {{event.title}}." }]
}
```

## For who runs it

- **The workspace counts and decides** (`packages/shared/src/automations/task-ledger.ts`). It writes a start into
  `automations-usage.json` beside `automations.json` before the run begins, so a runner that is killed does not forget it. Two starts at the same
  moment are asked one after the other. A run holds its limit of cost until it ended, so that runs side by side do not go above the month.
- **The platform remembers only that a task is full**, and until when (`cowork_tasks.full_by`, `full_until`), as the workspace said it last. While
  that holds, a message to its address is answered with 202 and `"skipped": true`, stands in the list with its reason, and wakes
  no workspace. A workspace that sleeps does not start 500 times for 500 alarms. After 24 hours at the latest the workspace is asked again.
- **From the workspace to the platform** go the runner events `task_limits.reached` and `task_limits.changed`, and `limit` with each task of
  `POST /internal/v1/runner/tasks` ([runner control channel](runner-control-channel.md)).
- **An owner hears it once.** Either the workspace says it a minute after the first skipped start, with the number of all of them, or, when it
  sleeps, the job `cowork.task_limit_notice` after a minute and a half.
- **Numbers.** `cowork_task_messages_total{outcome="skipped"}` counts what was skipped before the workspace.
