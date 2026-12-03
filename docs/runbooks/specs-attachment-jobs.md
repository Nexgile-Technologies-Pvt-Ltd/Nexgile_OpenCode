---
owner: SPC-17
last_reviewed: 2026-12-03
alerts: [SpecsAttachmentJobsDead]
---
# Attachment jobs dead

Status: Proposed with SPC-17 (#499). Alert: `SpecsAttachmentJobsDead` (ticket), in
`infra/observability/alerts/specs.yaml`.

## What it means

Two worker jobs of `apps/platform-api/src/specs/attachments.ts` failed their last attempt
(`jobs_dead_total{kind="specs.attachments.inspect"}` or `{kind="specs.attachments.sweep"}`):

- `specs.attachments.inspect` runs once per upload, after PLT-17's verification made the file `ready`. It reads the
  bytes, checks that they are the declared type, reads an image's size from its header and looks for secrets in text,
  then marks the attachment `ready` (and writes its `specs.attachment.added` activity) or `refused` (and deletes the
  file). It has 8 attempts with PLT-02's backoff. A dead inspection leaves its attachment `uploading`: the uploader's
  placeholder says "Still checking this file" and nobody else sees it. Nothing unsafe is shown: an attachment that was
  not inspected is never served to anyone.
- `specs.attachments.sweep` runs daily. It deletes, with their files, attachments deleted more than 30 days ago that no
  version of their document uses, uploads still `uploading` after 24 hours, refused ones after a day, the attachments
  of deleted comments and gone work items, and `spec_attachment` files whose row went with a hard-deleted project. A
  dead sweep deletes nothing: files stay in storage and count toward the organisation's storage quota until a run
  succeeds. Each run is safe to stop and rerun.

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Dead and failed attempts: `increase(jobs_dead_total{kind=~"specs\\.attachments\\..+"}[6h])` and
  `increase(jobs_failed_total{kind=~"specs\\.attachments\\..+"}[6h])`.
- Uploads and refusals: `increase(specs_attachments_uploaded_total[1h])` by `type`,
  `increase(specs_attachments_refused_total[1h])` by `reason`, and
  `histogram_quantile(0.95, sum by (le) (rate(specs_attachments_inspect_duration_seconds_bucket[15m])))`.
- PLT-17's storage: `storage_errors_total` and `storage_operation_seconds` by operation.
- Logs: Loki `{service_name="nexgile-platform-api"} | event = "job_dead"` and `| event = "job_failed"` with
  `kind = "specs.attachments.inspect"` or `"specs.attachments.sweep"` (the error), `| event = "specs.attachment.refused"`
  (ids, reason, type and size of each refusal) and `| event = "specs.attachments.swept"` (the counts of each run).
  Lines carry ids, never a file name or bytes.

## First 5 minutes

1. Which kind? Inspections dying point at reading the bytes; the sweep dying points at the database or the deletes.
2. Check PLT-17's storage readiness: `/readyz` on each instance, `checks.object_storage`. Storage unreachable or a
   bucket missing is the usual cause of dead inspections (`objects.read` fails). Follow
   [api-availability.md](api-availability.md) for a failing check.
3. Read the error of the `job_dead` lines. A statement or lock timeout points at load on `spec_attachments` or
   `objects`; a permission error on the sweep points at the `retention.sweep` system task
   (`apps/platform-api/src/SYSTEM_DB_USES.md`); "the payload names no attachment" is a job someone queued by hand.
4. Are other kinds dying too (`jobs_dead_total` of other kinds)? Then the worker or the database is the cause.

## Mitigations

- **Storage unavailable**: fix storage first (PLT-17). People can still read the images already there once it is back;
  uploads made meanwhile fail at the browser's `PUT` and the placeholder offers Retry.
- **Attachments stuck in "Still checking this file"**: once the cause is fixed, find them with
  `select org_id, id, created_at from spec_attachments where status = 'uploading' and object_id in (select id from objects where state = 'ready') order by created_at`
  (read-only, on a replica if there is one). Run their dead inspections again: each upload's job keeps its row
  (dedupe key `specs-attachment-inspect:<attachment id>`), so
  `update jobs set status = 'queued', attempts = 0, run_at = now(), last_error = null where kind = 'specs.attachments.inspect' and status = 'dead' and payload->>'attachmentId' = '<id>'`
  hands it to the worker again (leave out the last condition for every dead inspection). Or ask the uploader to remove
  the placeholder and upload the file again. Running the inspection twice is safe: an attachment that is no longer
  `uploading` is skipped. Those not fixed within 24 hours are deleted by the sweep, and the uploader uploads again.
- **The sweep failing**: nothing is urgent. Fix the cause; the next daily run catches up, in batches of 500 per kind.
- **A deploy broke a job**: roll back, or fix forward; both jobs are idempotent, so no cleanup is needed.

It is over when `jobs_dead_total{kind=~"specs\\.attachments\\..+"}` stops increasing and a `specs.attachments.swept`
line appears after the next daily run.

## When to escalate

- Inspections dead for more than an hour while storage is healthy: call SPC-17's owner with the job ids and errors.
- No successful sweep for 3 days, or an organisation near its storage quota because of files the sweep should have
  deleted: call SPC-17's owner.
- An attachment served (`302` on its URL) while its row is `uploading` or `refused`: that is a bug in the read rules;
  turn `cloud.uploads` off for the organisation ([kill-switches.md](kill-switches.md)) and start
  [security-incident.md](security-incident.md).
