---
owner: OPS-04
last_reviewed: 2026-12-10
alerts: [PlatformNotReady, PlatformUnhandledRejections, JobsQueueDeep, GitHubWebhookSignatures, GitHubRateLimitLow, GitInvalidConnections, KeyRotationOverdue, AuditDetailsInvalid, UsageRecordingBehind, UsageRollupDrift, CoworkWorkLiesStill, RunnerRegistrationFailures, RunnerEventsRejected, RunnerPlatformCallTimeouts, RunnerCredentialsRefused, DeployFailed, DriftOrCleanupFailed, CspViolationNewGroup, PermissionProbing, GitSsrfProbing, RevokedTokenInUse, StorageUsageDrift]
---
# Platform tickets

Status: Draft (OPS-04 M2, #463). The ticket alerts of the PLT issues' "Alerts" rows and of OPS-03 and WEB-10, in
`infra/observability/alerts/platform.yaml`, `infrastructure.yaml` and `logs/platform-logs.yaml`. Each opens a ticket for
the owner in its `owner` label; none pages. `DeployFailed` and `DriftOrCleanupFailed` count the failures OPS-03's
deploy, drift and clean-up jobs report (`nexgile_ci_job_runs_total`, from `scripts/deploy/ci-job-metric.ts`);
`CspViolationNewGroup` is raised by the error tracker (`delivered_by: sentry`), not by the ruler.

## What it means

### Readiness

PLT-01: an instance has answered `/readyz` with 503 for 5 minutes and never 200: its database or object storage check
fails, so the load balancer sends it no traffic. The others carry the load. Read its `/readyz` body (which check) and
its lines; one instance alone is usually its connection (restart it); all of them is [database.md](database.md) or
[object-storage-errors.md](object-storage-errors.md), which page.

### Unhandled rejections in the platform

#2287: a promise failed in platform-api while nobody waited for it (`unhandled_rejection`, with the stack; counted in
`unhandled_rejections_total`). The service goes on for everybody, as a runner does, but each one is a fault in the code,
and what it belonged to did not hear of it. A ticket for the owner of the code in the stack. An error that nobody
caught (`uncaught_exception`, a `fatal` line) does end the process with code 1, and it is started again.

### Job queue depth

PLT-02: more than 1,000 jobs of one kind have waited for 15 minutes (`jobs_queue_depth{kind}`). The workers do not keep
up: a burst (a bulk action, a backfill), a slow handler, or too few workers (`PLATFORM_JOBS_CONCURRENCY`, default 8
per instance). Watch whether it drains (`jobs_claimed_total{kind}` against the depth); a kind stuck behind another
kind's slow jobs needs more workers; a runaway producer is turned off with its feature's switch.

Many jobs of one organisation that wait for its own system (a Git server, a tracker, an address that hangs) do not stop the others: those get places
beside them, and the log says `worker_beside_slow` with the organisation (`org_id`) and how many of its jobs are slow. The depth then is that
organisation's own, and goes down when its system answers.

### Work from outside lies still

LST-4: the oldest message to a task, thread from outside, message to such a thread, or review of a pull request has waited for more than 15 minutes, and
nothing is known to hold it (`cowork_waiting_seconds{what}`, counted by the worker every minute). Whoever sent it sees "waiting" and no error.
Work that waits for a place, a budget, a right or a person says so, and does not count.

1. Look at `JobsQueueDeep`, `JobsDead`, `PlatformNotReady` and the runner alerts first: when no job runs, or no workspace starts, this one follows.
2. Else it is one piece that was forgotten. Find it (read only, the database's shell):
   `task`: `select org_id, workspace_id, reason, reason_since, tries, next_at, held_until from cowork_task_queues where reason in ('waking', 'unreachable') order by reason_since limit 5;`
   `thread`: `select org_id, workspace_id, id, state, state_at, work_job_at from cowork_threads where state in ('queued', 'starting') and waits_for is null order by state_at limit 5;`
   `message`: `select org_id, thread_id, id, created_at from cowork_thread_messages where state = 'waiting' order by created_at limit 5;`
   `review`: `select org_id, id, status, step, tries, updated_at, held_until, waits_until from pull_request_reviews where finished_at is null order by updated_at limit 5;`
3. The log lines with its id say how far it came (`task_starts.`, `cowork_threads.`, `review.`). A `next_at` or `held_until` far in the future after a clock
   that was wrong: the time of the machines comes first.
4. To get it going: stop and start its workspace, which reads everything of that workspace again; a review is asked for again with **Review again** or a new commit.
   Write down what it was in an issue: a piece that is forgotten is a mistake of ours.

### GitHub webhook signatures

PLT-05: more than 10 GitHub deliveries a minute have had an invalid signature for 5 minutes
(`github_webhooks_total{outcome="signature_invalid"}`). After a rotation of the App's webhook secret, the service has
the old one: GitHub's real deliveries are refused and lost until fixed. Put the current secret in the service's
settings ([github-app.md](github-app.md), "Rotating the webhook secret") and redeliver from the App's settings
("A delivery that seems lost"). Without a rotation: someone is probing; nothing to do while signatures are checked.

### GitHub rate limit

PLT-05: a GitHub App installation has less than 500 requests of its hourly limit left (`github_rate_limit_remaining`
by `installation`). Calls for that organisation will fail until GitHub resets the window. Find what spends it (PR
sync, drift checks, the code index; their `*_github_*` metrics by organisation); a loop is turned off with that
feature's switch.

### Invalid Git connections

PLT-06: more than 10 GitLab or generic Git connections became invalid in a day (`git_connections{state="invalid"}`,
set by the daily `git.token.validate`). Tokens revoked or expired at the host (normal one at a time), or a host that
answered errors during the check (many at once on one host). One host: check it answers, then run the check again
before telling organisations to reconnect.

### Key rotation

PLT-09: the newest signing key is more than 35 days old: the daily `keys.rotate_signing` job has not rotated it
(rotation is due at 30 days). Read its `job_failed` lines; `cd apps/platform-api && bun scripts/keys.ts rotate-signing`
rotates by hand ([keys.md](keys.md)).

### Audit details

PLT-10: audit rows of one action had details outside the catalogue (`audit_details_invalid_total{action}`). The row
was written with them cleaned, so nothing broke; the code that writes the action sends a field it should not. A ticket
for the team that owns the action ([docs/cloud/audit-log.md](../cloud/audit-log.md), "Adding an action").

### Usage recording

PLT-11: runner usage has not been counted for more than 2 hours (`usage_runner_seconds_last_hour_timestamp`): the
hourly `usage.runner_seconds` job is failing or not running. Plans' limits and billing see old numbers meanwhile. Read
its `job_failed` lines; once fixed, count each missed hour: `bun scripts/usage.ts runner-seconds --hour <ISO hour>`
(repeating an hour adds nothing).

### Usage drift

PLT-11: the daily `usage.reconcile` corrected rollup rows on two days in a row (`usage_rollup_drift_total{meter}`).
Something writes usage without updating the rollups. Which meter? A ticket for PLT-11 with the meter and the days;
billing reports of those days may need correcting ([billing-events.md](billing-events.md)).

### Runner registration

PLT-15: more than 5 runner registrations were refused in 10 minutes (`runner_register_total` by `outcome`, the
refusal reason). Usually runners of a new image whose version or bootstrap token the platform does not accept, or a
clock skew; the workspaces do not start. Many after a deploy: roll the runner image or platform-api back.

### Runner events rejected

PLT-15: more than 1% of the events runners sent were rejected over 30 minutes (`runner_events_rejected_total` by
`type` and `reason`). A runner and platform-api that disagree on an event's shape (a deploy of one without the
other), or events too large. Rejected usage events are usage not counted ([runner-tickets.md](runner-tickets.md#usage-not-metered)).

### Platform calls to runners

PLT-15: more than 5% of one service's calls to runners timed out over 15 minutes (`runner_platform_calls_total` by
`service`, `channel` and `outcome`). Runners slow or hung (`RunnerEventLoopLag`, `RunnerSilent`) or the network
between platform-api and the runners. Group by `channel` to see which call.

### Refused runner credentials

PLT-15: the runner routes refused a runner's credential (`runner_credentials_refused_total{reason}`). A runner with a
stale token after a key rotation, or something other than a runner calling the runner routes with a stolen or forged
token. One workspace after a restore: restart it. Several reasons from unknown callers:
[security-incident.md](security-incident.md).

### Deploy failed

OPS-03: a staging or production deploy job failed; the environment runs the previous release. Open the workflow run,
fix, and deploy again; production stays on the previous release, so nothing is broken for people. Step by step:
[deploy-and-rollback.md](deploy-and-rollback.md#a-deploy-failed).

### Drift or staging clean-up

OPS-03: the nightly drift check found infrastructure that differs from `infra/tofu`, or the staging clean-up failed and
staging kept what it should have removed. Open the run: an unexplained change made outside OpenTofu is a security
question ([security-incident.md](security-incident.md)); a known hand change is brought into `infra/tofu`. Step by
step: [deploy-and-rollback.md](deploy-and-rollback.md#infrastructure-drift) and
[the staging clean-up](deploy-and-rollback.md#the-staging-clean-up-failed).

### CSP violations

WEB-10: the error tracker saw a new kind of Content-Security-Policy violation (by directive and blocked origin) in the
web app within a day of its deploy. Either the release loads something the policy does not allow (fix the code or the
policy), or a browser extension or injected script (ignore it in the tracker). The tracker's rule is in
`infra/observability/sentry/alerts.yaml`.

### Permission probing

PLT-04: one person was refused more than 100 times in 10 minutes (`authz_denied` lines; the `action` field says what
they tried). A script with the wrong role is common; a person walking through other organisations' ids is not. Read
the actions and ids; deliberate: suspend the person (`bun run admin suspend --user …`, OPS-13) and follow
[security-incident.md](security-incident.md).

### Git SSRF probing

PLT-06: one organisation had more than 20 Git hosts refused by the address rules in 10 minutes (`git_ssrf_refused`):
someone enters Git addresses that resolve to private networks, to reach our internal services. The refusals worked;
repeated: suspend the organisation and follow [abuse.md](abuse.md).

### Revoked token in use

PLT-14: an API token was used more than 10 times in an hour after it was revoked or expired (`api_token_auth_failed`
with `reason` `revoked` or `expired`). Something still holds the old token: a script, or someone who took it. Tell the
organisation's owners (the token's id names it; [docs/cloud/api-tokens.md](../cloud/api-tokens.md#when-a-token-leaks)).

### Storage usage drift

PLT-17: the daily storage recount corrected an organisation's counted bytes by more than 100 MiB
(`storage_usage_drift`, with `stored_bytes` and `recomputed_bytes`). Something stored or deleted objects without
updating the counter, so quotas used the wrong number. A ticket for PLT-17 with the organisation and the classes
([object-storage.md](object-storage.md), "A quota dispute").

## Dashboard

The service overview, and Explore with the metric named in the alert's section, by its labels. Logs:
`{service_name="nexgile-platform-api"} | event="<the event named above>"`; a job's failures are its `job_failed` lines
(`kind`).

## First 5 minutes

1. Read the alert's section above: it names the metric, the log event and the usual causes.
2. Did a deploy (platform-api, the runner image, the web app, infrastructure) go out just before?
3. Is something paging at the same time (database, object storage, API availability)? Then this ticket is a symptom of
   that page; work on the page.

## Mitigations

The section of each alert says what fixes it. Deploys behind a ticket are rolled back with OPS-03's
`cloud-rollback.yml`; abuse is suspended with `bun run admin suspend` (OPS-13); a feature that harms the service is
turned off with its switch ([kill-switches.md](kill-switches.md)).

## When to escalate

- Anything that looks deliberate (permission or SSRF probing, refused runner credentials from unknown callers, an
  unexplained drift): follow [security-incident.md](security-incident.md).
- A ticket that keeps firing for a day: raise it with the owner in its `owner` label.
- People unable to work because of it (workspaces not starting, webhooks lost): raise an incident, SEV3 or SEV2.
