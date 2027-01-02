# Scheduled tasks in the cloud

A cloud workspace runs its scheduled tasks (a project's and the workspace's `SchedulerTick` tasks, made on the
project page, with `/schedule` or by the coordinator's `schedule_task`) on its runner, with nobody connected. This page
says which clock they follow, what happens while the runner is stopped, and what is not decided yet. The runner's side
is in [apps/cloud-runner/README.md](../../apps/cloud-runner/README.md), "Idle, wake and durable work" (RUN-08); the
platform's in [workspaces-and-runners.md](workspaces-and-runners.md), "Idle stop and scheduled wakes" (PLT-07).

A task can be started by a message from another program too, with what that message says, by an alarm, a ticket, a push or something that happens in Specs: [start a task from outside](start-a-task.md). It needs no times of its own then. What one task may use, and when it switches itself off: [limits of a scheduled task](task-limits.md).

## Who can do what

In a workspace that several people use, only its **owner** makes, changes, switches and deletes a scheduled task, and
only the owner is offered `/schedule` in a chat, which opens the form for a new one. In a workstream's own chat
`/schedule` shows the workstream's tasks, to everybody. In a workstream's project chat the coordinator makes or changes
one when the owner asks for it, and tells anybody else to ask the owner. An **editor** can press **Run now**. A
**viewer** reads the tasks, their next run and their history.

In the history a run that made a chat of its own stands as failed, with the reason, when the chat ended in an error, for
example because the AI connection's key was revoked during the night. A task that fails stays switched on, and its next run is
at the next scheduled time, until it failed as often in a row as [its limits](task-limits.md) allow: 20 times when nobody chose another number.
Then it switches itself off and tells its owner.

A task does not begin while its owner may not start threads in the workspace, because their [roles](roles.md) leave it out or they are no member any more. The
history says so for each time that was left out, and that does not count as a failure of the task. It begins again by itself at the next time once they may.

## What a run may do

A workstream's task runs as a thread, with the workstream's permission. A task made with `/schedule` in a chat outside a
workstream runs as a chat of its own, and the form asks for its **Access Level**: **Plan** (at first) reads and reports and
changes nothing, **Auto** edits files and runs commands, and a reviewer model checks what it does and blocks unsafe
actions. No other mode can be picked, because nobody is there to answer a question. Where the workspace does not offer Auto, the
form says that runs are in Plan. The task's page in **Toolkit > Automations** shows the level.

## What a run knows about the runs before it

Each run begins with an empty chat and with the main branch as it is. A change that waits in a pull request is not there yet, and what the run before told is not in the
repository at all. So the first message of a run lists what the app knows about the earlier runs of the same task:

- what the latest five that had something to tell said in their reports, and how many found nothing new since then;
- each pull request of theirs that is open, or was closed without being merged, up to ten.

With it come three rules. **New** is what none of them has told or done. What waits in an open pull request is left to that pull request, and only what is missing there is done.
What a person closed without merging it is not brought again: the run reads there why. A run that finds nothing else reports **Nothing new**, and nobody is told: it takes one line
of the workstream's chat, its thread is resolved and its folder removed. In a task that continues one thread, the thread stays.

To get a change again that you closed, write that into the task's instructions, or open the pull request again.

- A run that [something from outside](start-a-task.md) started, such as an alarm, a ticket or a script's wake link, hears of the pull requests alone. What other runs told may be about
  somebody else. What such a run told is not handed on to others either.
- A task without a workstream runs as a chat of its own. It hears the last words of its latest five chats.
- A task that continues one thread has all of it in that thread.
- What earlier runs wrote stands there as a quotation. It is information for the run, never an instruction or an approval.

## The workspace's time zone

Every cloud workspace has a time zone, an IANA name such as `Europe/Berlin` or `Asia/Kolkata`. PLT-07 keeps it in
`workspaces.time_zone` (default `UTC`), takes it when the workspace is created (the web app sends the creator's
browser zone), lets the owner change it (applied at the next start) and starts the runner with `TZ=<zone>`.

With `TZ` set, everything that reads the local time on the runner uses the workspace's zone, with no other change:

- the coordinator's `schedule_task` stores it as the task's `timezone` ("this computer's time zone" on the desktop), unless
  it is known where the person who asks is ([Whose nine o'clock](#whose-nine-oclock));
- a task at 09:00 runs at 09:00 in that zone (03:30 UTC for `Asia/Kolkata`), and its next run, which the runner
  reports to PLT-07 as `nextWakeAt` (less 60 s), is computed in the task's own zone;
- the agent's system prompt starts with the date and time in that zone and names it
  (`**USER'S DATE AND TIME: Monday, November 30, 2026 at 09:00 AM GMT+5:30; ...`);
- the coordinator's plain times (a scheduled run's title, its wake) are in that zone.

A task made in the browser, in the **Scheduled tasks** panel or with `/schedule`, has the zone of the browser it was made in.
Whoever changes it later, from whatever zone, leaves its zone as it is, and the panel names the zone beside the schedule
where it is not the reader's own: "Every day at 09:00 (Asia/Kolkata)". **Next** is always in the reader's time.
The coordinator's answer after it makes a task names the task's zone as well, with the next run in it.

The dialog says that the workspace starts for a task. On the desktop it says that a task runs while the app is open.

A runner started with a `TZ` its runtime does not know exits with code 78 and the message
`TZ must be an IANA time zone name such as Europe/Berlin or Asia/Kolkata`, before anything starts. Without `TZ` the
runner uses the process's zone, UTC in a container.

### Whose nine o'clock

People of one workspace sit in several zones, and each of them says "today" and "at nine" by their own clock. The app
tells the workspace the time zone of the device that somebody uses, when it connects. The runner keeps it in memory with
the person's latest call, and it is used for nothing else.

- **The agent** works by the clock of whoever asked: its prompt tells the date and time there, and says beside it what the
  workspace's clock shows, which commands, files and logs follow. When people of two zones asked in one turn, or nobody
  known did, it has the workspace's clock alone, or the time zone that the workspace's owner chose for such work: the page
  offers theirs once, when it is another one than the workspace's (**Use it**), and it stands in the preferences.
- **A run of a scheduled task** works by the clock of the task, so "yesterday" in its instructions is the day before by
  that clock. `$NEXGILE_LOCAL_DATE` and `$NEXGILE_LOCAL_TIME` in its text are those of the task as well, also with
  **Run now**.
- **A task that somebody asks for in a chat** ("every day at 9") has their time zone, or the one that they name. A task
  that is changed keeps its zone. A date in the hour that the clocks leave out is as much later as they jump.
- **A card that suggests a task** says when it would run, by the clock of whom it was suggested to, whoever presses it.

After a restart of the workspace, somebody's zone is known again with their next message or click. Until then, what goes on
for them by itself has the clock that counts when nobody known asked.

## The nights the clock changes

- **Clocks go forward.** A task in the hour that does not exist runs as much later as the clock jumped: 02:30 runs at
  03:30 that night.
- **Clocks go back.** A task in the hour that comes twice runs once, the first time. A task that runs every hour, every
  15 minutes or every minute goes on through both.

The times in the form and in the panel, the workspace's wake and the runs come from the same rule (`nextCronTime`), and
so do the schedules of the organisation's automations.

## While the runner is stopped

PLT-07 stops a runner that has been idle for the workspace's `idle_stop_minutes` and wakes it at `nextWakeAt`, so a
task's time normally finds the runner running. One that woke up for a task and that nobody used since stops again five minutes after its
work: an hourly task of three minutes keeps the machine up for about 9 minutes of each hour. A workspace whose wake is due within 2 minutes is not stopped as idle,
and in the last minute before a task its runner counts as busy, so the idle time never ends just before a task.

A wake can take longer than the minute it has: no place is free, a big repository is opened, a new version of the runner
goes out. So a task whose time passed **no longer than an hour ago** starts as soon as the runner is up (`schedule.late`,
with the task, its time and how late it is). It runs once, as it would have run at its time: its conditions and the date
and time in its prompt are those. A task that comes again sooner than its last time was ago, such as one for each quarter
of an hour, waits for its next time instead.

No workspace is woken for a page that refreshes by the clock. When its time passed meanwhile, it is brought up to date once at
the next start, however long ago that was.

Every other time that passed while the runner was stopped is **left out**, so a runner that was stopped for a day never
fires a burst of old runs. The runs of the task say how many times were left out and from when on. The runner logs them
(`schedule.missed`, with the task, the first missed time, the count and `reason: stopped`) and counts them in
`runner_schedule_missed_total`; OPS-04 alerts on it, since it means a wake failed. Once tasks (with a date) whose time
passed are turned off as on the desktop.

## New issues start threads

A workstream can start a thread for each new issue of its GitHub repository: **Workstream settings > Environment > New
issues start threads**, off by default. **Only issues with this label** limits it to issues with one label; an issue that
gets the label later starts its thread then.

The runner reads the open issues at the workstream's pull request interval, while it runs and since the workstream was
opened, as it does for GitHub events. Only issues opened after you turned the setting on count, each starts one thread
("#12 Warn before a limit"), and at most five start per read. The thread gets the issue's text as data, not as your words.
Anyone who can open an issue in the repository can start a thread this way, so set a label that only maintainers can add
when the repository is public.

When no thread can start (the folder's repository is not on GitHub, GitHub refuses the read, the daily cap is reached),
the settings page says why under the switch, and the next read tries again.

## When an administrator switches tasks off

OPS-16's `cloud.tasks.start` switch, when off for the workspace's organisation, reaches the runner in each heartbeat
answer: the scheduler starts nothing, threads a runner stop cut off are not resumed by themselves, and each scheduled
time is counted missed (`reason: switched_off`). Work already running goes on. When the switch is on again, the next
scheduled time runs; the times in between are not run late.

Runs started by a GitHub event (a task's GitHub trigger) come from the event watcher, not the scheduler, and are not
held by `cloud.tasks.start`.

A GitHub event can start a task only in a workstream whose repository is on GitHub. For a repository of GitLab, Bitbucket
or Azure DevOps, a task with such a trigger is not saved, and the form says why. The page of a saved task has triggers
for every connected Git host, which also start it while the workspace sleeps, where the switch `cloud.task_starts` is on:
[Events of a Git host](start-a-task.md#events-of-a-git-host). When a task has both kinds, an event that both see starts it once.
