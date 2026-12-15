---
owner: OPS-04
last_reviewed: 2026-12-10
alerts: [RunnerWakeP95, RunnerWakeP50, RunnerCreateP95, RunnerStartFailures, RunnerCrashLoop]
---
# Runner wake time, create time and start failures

Status: Draft (OPS-04 M2, #463). Alerts: `RunnerWakeP95`, `RunnerCreateP95` and `RunnerStartFailures` (page),
`RunnerWakeP50` and PLT-07's `RunnerCrashLoop` (ticket), in `infra/observability/alerts/slo-runners.yaml`. One
workspace that will not start, reported by a person, is [runner-failed.md](runner-failed.md) or
[runner-wake.md](runner-wake.md).

## What it means

People wait too long for a workspace, or it does not start at all:

- **Wake time**: `gateway_wake_seconds`, from the first wake a browser connection asked for to the workspace running
  (PLT-08). The targets (docs/cloud/slo.md) are p95 45 s (page) and p50 20 s (ticket).
- **Create time**: `runner_start_seconds{job="nexgile-platform-api"}`, a workspace's first runner instance from
  creation to `running`, the clone left out (PLT-07). Target p95 90 s.
- **Start failures**: more than 5% of creates and wakes in 10 minutes ended `failed` with `start_timeout` (the runner
  did not pass its readiness checks within `RUNNER_START_TIMEOUT_SECONDS`, default 120) or `provider_error` (the
  hosting provider kept refusing; a blocked image pull ends as one of these).

`crash_loop` is not a start failure: the runner ran and crashed more than `RUNNER_MAX_RESTARTS` (default 3) times in
10 minutes. `quota` is a plan limit, not a failure ([quota-stops.md](quota-stops.md)).

### Runner crash loop

`RunnerCrashLoop` opens a ticket for each workspace that entered `crash_loop`. Its desired state is now `stopped`;
nothing wakes it until someone presses Start. Many at once after a runner image deploy is the start-failure page's
problem, not a ticket each.

## Dashboard

The runners dashboard and the SLO overview. In Explore:

- Wake p95 and p50: `histogram_quantile(0.95, sum by (le) (rate(gateway_wake_seconds_bucket{job="nexgile-platform-api"}[30m])))`.
- Create p95: `histogram_quantile(0.95, sum by (le) (rate(runner_start_seconds_bucket{job="nexgile-platform-api"}[1h])))`.
- Failures by reason: `sum by (reason) (increase(runner_failures_total{job="nexgile-platform-api"}[30m]))`.
- Provider errors: `sum by (method) (increase(runner_provider_errors_total{job="nexgile-platform-api"}[30m]))`.
- Workspaces by state: `runners_by_state` (`starting` piling up while `running` stays flat is a start problem).
- Logs: `{service_name="nexgile-platform-api"} | event=~"runner_failed|runner_provider_error|runner_readiness_check_failed|runner_crashed"`
  and, for one workspace, the runner's own lines (`workspace_id="<id>"`).

## First 5 minutes

1. Did a runner image or platform-api deploy go out in the last hour (the deploy markers on the dashboard)? Starts
   that fail or slow down right after one point at it.
2. Which reason grows? `provider_error` with `runner_provider_errors_total` rising is the hosting provider (its status
   page, quotas, the node pool); `start_timeout` is the runner itself (read one failed workspace's
   `runner_readiness_check_failed` lines and its runner's own lines: which check does it not pass?).
3. Slow, not failing: is it every workspace or a few large ones? Compare wake p50 with p95. A high p95 with a normal
   p50 is often big volumes or one slow node; both high is image pulls or the provider's capacity
   ([capacity.md](capacity.md), `RunnersNearCapacity`).
4. Is `cloud.runner.wake` or `cloud.workspace.create` off for some organisations (`bun run admin flags list`)? Refused
   wakes answer at once and are not counted.
5. `RunnerCrashLoop`: read the workspace's last runner lines for the exit code; exit 78 is a refused volume (RUN-04),
   exit 70 an internal error (`RunnerExits`).

## Mitigations

- **A bad runner image**: roll it back with OPS-03's `cloud-rollback.yml`; failed workspaces then start again when
  people press Start (or by the steps in [runner-failed.md](runner-failed.md)).
- **The hosting provider refusing or out of capacity**: stop new load with `cloud.workspace.create` and, if wakes make
  it worse, `cloud.runner.wake` ([kill-switches.md](kill-switches.md)); say so on the status page. On Kubernetes
  hosts, a lost host, a volume stuck attaching and a quota reached have their steps in
  [runner-hosts.md](runner-hosts.md).
- **One workspace in `crash_loop`**: follow [runner-failed.md](runner-failed.md); if its runner refuses its volume,
  see [runner-volume-claim.md](runner-volume-claim.md).

## When to escalate

- More than 20% of starts failing, or wake p95 over 2 minutes, for 15 minutes: SEV2, page the second person.
- No workspace starts at all: SEV1.
- The cause is the provider's: open a case with it and follow its status page; the cause is in the reconciler: call
  the owner of PLT-07.
