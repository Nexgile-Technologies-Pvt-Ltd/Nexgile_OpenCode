---
owner: PLT-02
last_reviewed: 2026-12-10
alerts: [JobsDead, JobsDeadPrivacy]
---
# Dead jobs

Status: Draft (OPS-04 M2, #463, for PLT-02's job queue). Alerts: `JobsDead` (ticket, any kind but `privacy.*`) and
`JobsDeadPrivacy` (page), in `infra/observability/alerts/infrastructure.yaml`. The queue itself is
[docs/cloud/database.md](../cloud/database.md#jobs).

## What it means

A background job failed its last attempt (`jobs_dead_total{kind}` grew in 15 minutes). It will not run again by
itself: whatever it was doing (an email, a sync, a check, a deletion) did not happen. The alert names the kind; many
kinds have a runbook of their own (`specs-*-jobs`, [specs-knowledge.md](specs-knowledge.md),
[specs-pr-sync.md](specs-pr-sync.md), [privacy-requests.md](privacy-requests.md)), which says what the kind does and
whether it is safe to run again.

`JobsDeadPrivacy` pages because a person's deletion or export (`privacy.deletion`, `privacy.export`,
`privacy.retention`) is now late, and those have legal deadlines (OPS-07).

It does not mean the worker is down: a stopped worker leaves jobs `queued` (`jobs_queue_depth` grows, `JobsQueueDeep`),
not dead.

## Dashboard

The service overview's jobs row. In Explore:

- `sum by (kind) (increase(jobs_dead_total{job="nexgile-platform-api"}[1h]))` and
  `sum by (kind) (increase(jobs_failed_total{job="nexgile-platform-api"}[1h]))` (failures before the last attempt).
- `max by (kind) (jobs_queue_depth)`.
- Logs: `{service_name="nexgile-platform-api"} | event="job_dead"` (kind, id, attempt) and the `job_failed` lines
  before it, whose error says why.

## First 5 minutes

1. Read the dead jobs, through the system connection (as in [docs/cloud/database.md](../cloud/database.md#runbook)):
   `select id, kind, org_id, attempts, finished_at, left(last_error, 300) from jobs where status = 'dead' and
   finished_at > now() - interval '1 hour' order by finished_at desc limit 20`.
2. One job, or every job of the kind? Every job of a kind dying is a dependency (an outside service, a credential, a
   deploy that changed the payload); one job is usually its data (a deleted organisation, a file that is gone).
3. Did a platform-api deploy go out just before the first one died? A handler that throws on every payload dies after
   its attempts.
4. For a privacy kind: which request (`payload`), and when is it due? [privacy-requests.md](privacy-requests.md) has
   the deadlines and the queries.

## Mitigations

- **Fix the cause first**, then run the work again. The kind's own runbook says how; where it says nothing, a dead
  job is put back (it is idempotent unless its runbook says otherwise):
  `update jobs set status = 'queued', attempts = 0, run_at = now(), last_error = null where id = '<id>' and status = 'dead'`.
- **A whole kind dying after a deploy**: roll the deploy back (OPS-03's `cloud-rollback.yml`), then put the dead jobs
  back as above, kind by kind.
- **A privacy job**: put it back once the cause is fixed and follow [privacy-requests.md](privacy-requests.md) until
  the request is done; record the delay for OPS-07.

## When to escalate

- A privacy job that cannot finish before its deadline: tell the owner of OPS-07 the same day.
- Dead jobs of many kinds at once: treat it as a platform incident (SEV2) and check the database
  ([database.md](database.md)).
- The kind belongs to a feature issue: open a ticket for that issue's owner with the job ids and the error.
