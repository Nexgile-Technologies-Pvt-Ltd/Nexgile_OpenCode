---
owner: SPC-06
last_reviewed: 2026-12-03
alerts: [SpecsVersionsPruneDead]
---
# Version retention job failing

Status: Proposed with SPC-06 (#476). Alert: `SpecsVersionsPruneDead` (ticket), in
`infra/observability/alerts/specs.yaml`.

## What it means

The hourly `specs.versions.prune` job (`apps/platform-api/src/specs/versions/prune.ts`, on the worker role) deletes the
automatic versions of spec documents that the retention rules no longer keep, and drops old editing state. It failed
its last attempt (`jobs_dead_total{kind="specs.versions.prune"}`).

Nothing was lost and people notice nothing: versions are only kept longer than the rules say. Until a run succeeds,
the versions table grows, and a document that reaches `SPECS_MAX_VERSIONS_PER_DOCUMENT` (5,000) keeps more until the
next run. Each run is safe to stop and rerun, so the next hourly run catches up.

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Dead and failed attempts: `increase(jobs_dead_total{kind="specs.versions.prune"}[6h])` and
  `increase(jobs_failed_total{kind="specs.versions.prune"}[6h])`.
- Versions deleted: `increase(specs_versions_pruned_total[6h])`.
- Logs: Loki `{service_name="nexgile-platform-api"} | event = "job_dead"` and `| event = "job_failed"` with
  `kind = "specs.versions.prune"` (the error), and `| event = "specs.versions.prune"` for the runs that finished.

## First 5 minutes

1. Is it every run since a time, or one run? A deploy or a migration at that time points at the code or the schema.
2. The error of the `job_dead` line: a statement timeout or a lock timeout points at load on `spec_document_versions`;
   a permission error points at the `retention.sweep` system task (`apps/platform-api/src/SYSTEM_DB_USES.md`).
3. Are other jobs dying too (`jobs_dead_total` of other kinds)? Then the worker or the database is the cause.

## Mitigations

- **The database is slow or locked**: nothing to do for the job; once the database is healthy the next run catches up.
- **A deploy broke the job**: roll back, or fix forward; runs are idempotent, so no cleanup is needed.
- **Versions grow while it is broken**: nothing is urgent below the per-document cap; watch the table size in the
  `specs.versions.pruned` log lines of the last good run.

It is over when a `specs.versions.prune` run finishes (its log line) and `jobs_dead_total{kind="specs.versions.prune"}`
stops increasing.

## When to escalate

- No successful run for 24 hours: call SPC-06's owner.
- A run that deleted a named, approval, import, export or restore version, or the newest version of a document: that is
  a bug in SPC-06's rules; stop the worker role's job (turn the worker off or remove its schedule) and call the owner.
