---
owner: SAG-04
last_reviewed: 2026-12-04
alerts: [SpecsAutomationsSchedulerLag, SpecsAutomationRunsFailing]
---
# Project automations late or failing

Status: Proposed with SAG-04 (#462). Alerts: `SpecsAutomationsSchedulerLag` and `SpecsAutomationRunsFailing` (both
ticket), in `infra/observability/alerts/specs-automations.yaml`. How automations work: the Automations section of
[apps/platform-api/README.md](../../apps/platform-api/README.md#automations); what people see and what each run's
message means: [docs/specs/automations.md](../specs/automations.md).

## What it means

A spec project's automation has a trigger (a schedule, a time, a push, a project event), one action (an agent job, a
cloud task or a webhook), a member it runs as and the restrictions they agreed to. Each firing is a row of
`automation_runs` (kept 90 days), also when it is skipped. The pieces, all PLT-02 jobs on the worker:

- `automations.schedule`, `automations.event`, `automations.debounce`, `automations.push` decide a run and queue it;
- `automations.run` claims a queued run and does its action: SAG-01's `createAgentJob`, HND-02's `startCloudTask`, or
  a webhook send through `safeFetch`;
- `automations.run_watchdog` (every 30 seconds while a run is going) ends it with its agent job or cloud run, or
  `lost`; `automations.webhook_retry` sends a webhook again 5, 30 and 60 minutes after a failed send;
  `automations.stop` stops the agent job or cloud run of a canceled run.
- `specs.activity.automations.run_as_access` (a SPC-01 activity job of `specs.member.removed`) pauses the automations
  a person runs in a project when they are removed from it and have no role there any more (`run_as_no_access`, with
  notices). A person who leaves or is removed from the organisation is handled in that removal's own transaction
  (PLT-04's `onMemberRemoved`), not by a job. `automations.run` still pauses one whose run-as person has no access
  when it runs (a project made private, for one).

- **`SpecsAutomationsSchedulerLag`**: the p99 of `automation_scheduler_lag_seconds` (from a schedule's due time to its
  run starting) has been over 5 minutes for 15 minutes. Schedule and once automations start late; a time missed while
  nothing ran runs once, never once per missed time. Usually the worker is down, behind or short of database
  connections; the other triggers are late too, but have no metric of their own.
- **`SpecsAutomationRunsFailing`**: more than half of the runs that finished in the last hour (succeeded, failed or
  canceled; at least 20) failed. Skipped runs (a limit, the switch, Pause all, the loop guard) are not in it. A run's
  `error_code` says why: SAG-01's and HND-02's own codes (`turn_failed`, `runner_unavailable`, `budget_reached`,
  `invalid_target`, …), or this issue's (`webhook_rejected`, `webhook_refused`, `webhook_unreachable`,
  `webhook_secret_missing`, `invalid_action`, `lost`, `run_error`). Each automation that fails 5 times in a row pauses
  itself (`failing`) and its creator, run-as person and the project's admins are told, so one organisation's broken
  webhook stops on its own.

Dead jobs of the `automations.*` kinds are ticketed by OPS-04's "Dead jobs" rule.

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Runs by status: `sum by (trigger, action, status) (increase(automation_runs_total{job="nexgile-platform-api"}[1h]))`.
- Skips by reason: `sum by (reason) (increase(automation_skips_total{job="nexgile-platform-api"}[1h]))`.
- Schedule lag: `histogram_quantile(0.99, sum by (le) (rate(automation_scheduler_lag_seconds_bucket[5m])))`.
- Webhook sends: `sum by (result) (increase(automation_webhook_requests_total{job="nexgile-platform-api"}[1h]))`
  (`2xx`, `4xx`, `5xx`, `timeout`, `refused`, `error` for no connection).
- The jobs behind them: `jobs_queue_depth{kind=~"automations.*"}` and `jobs_dead_total{kind=~"automations.*"}`.
- Logs (platform-api): Loki `{service_name="nexgile-platform-api"} | event =~ "automations.*"`. Lines carry `org_id`,
  `automation_id`, `run_id` and codes, never a prompt, an instruction, a URL path, a body or a header value:
  `automations.run_queued`, `automations.run_started`, `automations.run_finished` (`status`, `skipped_reason`,
  `error_code`, `duration_ms`), `automations.action_refused` (`code`),
  `automations.run_held` (other work of the agent holds the rest of the day's cost: tried again every minute for half an hour), `automations.run_stopped`,
  `automations.webhook_refused` (`reason`, the host only), `automations.scheduler_lag` (`seconds`, at most once a
  minute per instance), `automations.org_paused`, `automations.paused` (one automation paused, `reason`).
- Who was told what: `select user_id, type, payload ->> 'reason' as reason, payload ->> 'kind' as kind, created_at from notifications
  where type like 'automations.%' and payload ->> 'automationId' = '<automation>' order by created_at;` (as the organisation).
  `automations.needs_look` is a failure or a used up limit, `automations.run_waits` calls that wait. An email of the latter
  that ends `cancelled` with `nothing_waits` was not needed any more.

## First 5 minutes

1. Find a run. From a person's report, the automation's run history shows its id (`GET
   /api/v1/orgs/<org>/automations/<automation>/runs`, every project member); from the logs, `automations.run_finished`
   with `status="failed"`. Then, as the organisation: `begin; set local
   app.org_id = '<org>'; select id, automation_id, status, skipped_reason, error_code, agent_job_id, thread_ref,
   webhook_status, cost_usd, chain_depth, created_at, started_at, finished_at from automation_runs where id =
   '<run>'; rollback;`. An agent job run: `agent_job_id` is SAG-01's job ([specs-agent-jobs.md](specs-agent-jobs.md));
   a cloud task: `thread_ref->>'cloudRunId'` is HND-02's run, `work_item_runs.automation_run_id` points back
   ([handoff-cloud-runs.md](handoff-cloud-runs.md)).
2. `SpecsAutomationsSchedulerLag`: is the worker running and claiming jobs (`jobs_queue_depth` growing, its
   `worker_poll_failed` lines, `db_pool_waiting`)? Look for `automations.scheduler_lag` lines and when they began.
3. `SpecsAutomationRunsFailing`: group the failures by `error_code` (Loki: `sum by (error_code) (count_over_time({service_name="nexgile-platform-api"} | json | event = "automations.run_finished" | status = "failed" [1h]))`)
   and by `org_id`. One organisation's webhook answering 4xx or 5xx is theirs to fix, and pauses itself after 5 runs;
   many organisations failing the same way is ours.

## Mitigations

### Schedules run late

Bring the worker back or give it room: restart a stuck worker, scale it out, or end what holds the database
([api-availability.md](api-availability.md)). Nothing needs replaying: each automation's pending `automations.schedule`
job runs once when claimed and counts its next time from then. Do not move `jobs.run_at` by hand.

Many schedules sharing one minute (09:00 on weekdays) is a burst of two jobs per automation. A worker runs
`PLATFORM_JOBS_CONCURRENCY` jobs at once (8 by default): measured with `apps/platform-api/scripts/automations-load.ts`
on 4 cores, 10,000 automations due in one minute start within 178 s at p99 with 8 and within 46 s with 64 (one worker
of 64 or two of 32). If the lag comes back at the same time each day, raise the setting or add a worker replica.

### Runs failing

By `error_code`:

- `turn_failed`, `runner_unavailable`, `timeout`, `lost` with agent jobs: SAG-01's runbook
  [specs-agent-jobs.md](specs-agent-jobs.md); automation runs follow the agent jobs.
- `thread_failed`, `budget_reached`, `runner_unavailable` with cloud tasks: [handoff-cloud-runs.md](handoff-cloud-runs.md).
- `webhook_unreachable` or `webhook_rejected` for many organisations: check egress from the worker (DNS, the proxy,
  outbound HTTPS). For one organisation, it is their receiver; the automation pauses itself `failing` after 5 runs.
- `lost`: the watchdog could not find the run's agent job or cloud run after 5 minutes. Check that the SAG-01
  dispatcher and HND-02 are running; a few after a deploy are expected.
- `run_error`: the run job failed 5 times; the `automations.run` job's `last_error` (`select last_error from jobs where
  kind = 'automations.run' and payload->>'runId' = '<run>'`) says why. A bug: escalate.

### Webhook refusals

`webhook_refused` means `safeFetch` sent nothing: the URL is not `https:`, has a user name or password, its host is not
in the run's allowed hosts, the host (or a redirect's host) resolves to a private, loopback or link-local address, or
it redirected more than 3 times or to a host not allowed. The `automations.webhook_refused` line has the `reason` and
the host. These are the guard working: tell the organisation which (the host must be in the automation's allowed
hosts, which a project Admin sets and the run-as person accepts with Take over; private addresses are never allowed).
Never widen the guard for one customer. A sudden rise of `address_blocked` for a public host can mean its DNS changed
or someone is probing: look at the hosts, and treat a pattern of internal addresses as [security-incident.md](security-incident.md).

### Pause one organisation

An organisation's Owner or Admin presses **Pause all automations** (`POST /api/v1/orgs/<org>/automations/pause`):
new runs are skipped `org_paused`, queued and running ones canceled and their agent jobs and cloud runs stopped within
a minute; **Resume** undoes it. When the organisation cannot or should not do it themselves, the operator turns the
switch off for them alone: `bun run admin flags set specs.automations --deny-org <slug> --reason "<ticket>" --operator
<your email>` ([kill-switches.md](kill-switches.md#specsagent_drafting-specsrun_in_cloud-specsautomations)), and
`--remove-deny-org <slug>` to give it back.

### The switch

For everyone: `bun run admin flags kill specs.automations --reason "<incident>" --operator <your email>`. Create, Add
of a recommended automation, turn on, Run now and Test answer 403 `feature_disabled`; new runs are skipped
`feature_disabled`; queued and running ones are canceled and their work stopped within a minute (the watchdog checks
every 30 seconds). Back on: `bun run admin flags set specs.automations --enabled true …`; nothing missed is replayed.
When the database itself is the problem, `AUTOMATIONS_DISABLED=true` in the platform-api environment does the same
without reading the flags (it needs a restart of the instances).

## When to escalate

- Runs failing with `run_error`, or `lost` while SAG-01 and HND-02 are healthy: SAG-04's owner, with a few `run_id`s
  and the `last_error` of their jobs.
- Lag over an hour that a worker restart does not fix: the platform on-call, as [api-availability.md](api-availability.md).
- Any sign that a webhook reached a private address, that a secret header value, a prompt or a body appeared in a log
  line or audit row, or that a run acted beyond its run-as person's permissions: SEV2 through
  [security-incident.md](security-incident.md), and turn `specs.automations` off first.
