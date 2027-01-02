---
owner: RUN-08
last_reviewed: 2026-12-03
alerts: []
---
# A runner that does not wake, and threads resumed too often

Status: Draft (OPS-09, #407), from RUN-08 (the runner's "Idle, wake and durable work" in
[apps/cloud-runner/README.md](../../apps/cloud-runner/README.md)) and PLT-07's
[workspaces-and-runners.md](../cloud/workspaces-and-runners.md#idle-stop-and-scheduled-wakes). Started by people: a
scheduled task that did not run, a workspace that stays "Starting" when someone opens it, or a thread that keeps
starting again by itself. How scheduled tasks behave for people is in
[scheduled-tasks.md](../cloud/scheduled-tasks.md).

How waking works, in short: PLT-07 stops a runner that has been idle for the workspace's `idle_stop_minutes` (no open
connection, `busy: false`), and after 5 minutes when it woke up by itself and nobody used it since. It wakes a stopped one when a person connects (`connect`), presses Start (`api_start`), at
the runner's `nextWakeAt` (`scheduled`: the next run of a scheduled task, less 60 s), for a GitHub event a task waits
for (`github_event`) or for a platform call (`platform_call`). The latest time of a task that passed no longer than an
hour ago runs when the runner is up (`schedule.late`). Any other one that passed while the runner was stopped is never
run: the runner counts it in `runner_schedule_missed_total` and logs `schedule.missed`, and the task's runs say it.

## When to use it

- "My task at 09:00 did not run", or `runner_schedule_missed_total` grows (each miss means a wake failed).
- A workspace stays on "Starting your workspace" for minutes (the browser sees close code 4101 again and again).
- A thread was resumed by itself several times, or the runner sent `thread.resume_limit` for it (stored by the
  platform; PLT-12 does not notify anyone of it yet).

## A runner that does not wake

1. Find the workspace (its address, `/o/<slug>/agents/w/<workspace id>`) and read its recent states and wakes:

   ```sql
   select state, desired_state, state_reason, next_wake_at, last_active_at, idle_stop_minutes, time_zone from workspaces where id = '<id>';
   select at, from_state, to_state, reason from workspace_events where workspace_id = '<id>' order by at desc limit 20;
   ```

2. By what you see:
   - `failed`: nothing wakes a failed workspace, not even a schedule. Follow [runner-failed.md](runner-failed.md).
   - `stopped` with `next_wake_at` empty while the workspace has an enabled scheduled task: the runner did not report
     its next wake in its last heartbeat before the stop. Check the runner's `runner.heartbeat` lines before the stop
     (`failed` beats) and the task in the workspace (enabled, a valid `cron`, its `timezone`). A task made with an
     explicit time zone keeps it; one made in the cloud uses the workspace's `time_zone`.
   - `stopped` with `next_wake_at` in the past: the wake was refused. Loki
     `{service_name="nexgile-platform-api"} | event = "workspace_scheduled_wake_refused"` says why: the organisation's
     running limit (it is tried again every 5 minutes; a place that is free within the hour still runs the task), the owner left the organisation (never woken), a suspension.
   - `starting` for longer than `RUNNER_START_TIMEOUT_SECONDS`: the start is stuck at the provider; it ends `failed`
     with `start_timeout` ([runner-failed.md](runner-failed.md)).
   - Woken on time, but the task did not run: the runner was up and its scheduler did not start the run. Is OPS-16's
     `cloud.tasks.start` switch off for the organisation (`bun run admin flags list`,
     [kill-switches.md](kill-switches.md))? Then each time is counted missed with `reason: switched_off`, by design.
3. One workspace or many? `sum(increase(runner_schedule_missed_total[1h]))` and
   `histogram_quantile(0.95, sum by (le) (rate(runner_wake_seconds_bucket[1h])))` in Grafana Explore. Many workspaces
   missing their times at once is the reconciler or the hosting: check `runner_reconcile_pass` durations (near
   `RUNNER_RECONCILE_INTERVAL_SECONDS` means it is behind) and `runner_provider_errors_total`.
4. To run a missed task now, the person opens the workspace (which wakes it) and presses **Run now** on the task in
   the project's schedules; times that passed more than an hour ago are left out on purpose, so nothing else replays them.

## Threads resumed too often

After a runner start, threads that a runner stop cut off (`app_closed`, less than 24 hours old) are resumed without
anyone connecting, at most 3 times per thread within 24 hours. The fourth time the thread waits for the person's
**Resume** and the platform gets one `thread.resume_limit` event. `runner_auto_resume_total{result}` counts `resumed`,
`limit` and `not_started`.

1. A thread that hits the limit was cut off three times in a day: the runner keeps stopping under it. Find why it
   stopped (the workspace's `workspace_events`: `idle` while the thread worked means the runner did not report it
   busy, `crash_restart` a crash, `api_stop` a person, `quota` the organisation's limit, `abuse` OPS-13's detector).
2. `idle` stops during a thread's turn are a RUN-08 bug (`thread_working` should hold the runner busy): send the
   workspace id, the thread id and the stop times to the RUN-08 owner.
3. Crashes: [runner-failed.md](runner-failed.md), "A workspace stuck in `failed`", step 4.
4. The person resumes the thread when the cause is fixed. To reset a workspace's counts (after a fix, at the owner's
   request), delete `cloud-auto-resume.json` in the runner's config folder while the runner is stopped.

## When to escalate

- `runner_schedule_missed_total` grows for many organisations, or `runner_wake_seconds` p95 is over 60 s for 30
  minutes: page the PLT-07 owner; post on the status page with [comms-templates.md](comms-templates.md).
- Threads of many workspaces hit the resume limit after a deploy: page the RUN-08 owner and consider rolling the
  runner image back.
