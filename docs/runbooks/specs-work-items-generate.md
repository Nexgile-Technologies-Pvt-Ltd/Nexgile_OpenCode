---
owner: SPC-10
last_reviewed: 2026-12-03
alerts: [SpecsWorkItemsGenerateDead, SpecsWorkItemsSyncFailing]
---
# Work items not generated, or out of step with tasks.md

Status: Proposed with SPC-10 (#385). Alerts: `SpecsWorkItemsGenerateDead` and `SpecsWorkItemsSyncFailing` (tickets), in
`infra/observability/alerts/specs.yaml`.

## What it means

A spec's work items are made from the task lines of its `tasks.md` and then kept in step with it
([docs/specs/work-items.md](../specs/work-items.md); the code is `apps/platform-api/src/specs/work-items/`).

- **Generation.** When a spec's tasks phase is approved, the activity row `specs.phase.approved` queues the PLT-02 job
  `specs.activity.work_items.generate`. Its handler runs `generateWorkItems` as the approver: it makes an item for each
  line without an `_Item:` line, then writes those lines into the live document in one server change. A job that fails
  is retried; one that fails its last attempt is `dead`, counted in `jobs_dead_total{kind="specs.activity.work_items.generate"}`
  and logged as `specs.work_items.generate_failed` (spec id, activity id, error name). `SpecsWorkItemsGenerateDead`
  fires on any of them in 15 minutes. People feel it as an approved plan with no work items (or only some), and agents
  get no keys to work on.
- **Sync.** After each new revision of a `tasks.md` whose spec has items, and in the worker's
  `specs.work_items.reconcile` job that each change of a linked item queues, `reconcileSpec` compares the document with
  the items. A failure is counted in `specs_work_items_sync_failures_total` and logged as `specs.work_items.sync_failed`
  (document id and revision, or spec id and attempt). `SpecsWorkItemsSyncFailing` fires on more than 5 in 15 minutes.
  People feel it as a tick in `tasks.md` that does not change the item's status, or a status set on the item page that
  does not change the checkbox.

Nothing is lost in either case: generation is idempotent (a second run makes nothing that exists, and links the items a
stopped run made instead of making new ones), and each sync compares the whole document, so the next one catches up.

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Dead generation jobs: `sum(increase(jobs_dead_total{kind="specs.activity.work_items.generate"}[1h]))`, and attempts
  that threw: `sum(increase(jobs_failed_total{kind="specs.activity.work_items.generate"}[1h]))`.
- Sync failures: `sum(increase(specs_work_items_sync_failures_total[15m]))`; conflicts left out (a loop or the limit in
  `_Depends:` lines): `sum by (reason) (increase(specs_work_items_sync_conflicts_total[1h]))`.
- Sync time: `histogram_quantile(0.95, sum by (le) (rate(specs_work_items_sync_seconds_bucket[5m])))`.
- Items made: `sum(increase(specs_work_items_generated_total[1h]))`; items by status: `sum by (status) (specs_work_items)`.
- The co-editing service the generation and sync write through: `specs_collab_fanout_connected`,
  `specs_collab_materialize_failures_total` ([specs-collab-not-syncing.md](specs-collab-not-syncing.md)).
- Logs: Loki `{service_name="nexgile-platform-api"} | event = "specs.work_items.generate_failed"` (`spec_id`,
  `activity_id`, `error_name`), `| event = "specs.work_items.sync_failed"`, and the worker's `job_dead` lines with
  `kind = "specs.activity.work_items.generate"`.

## First 5 minutes

1. Which specs? Group the `specs.work_items.generate_failed` or `sync_failed` lines by `spec_id` or `document_id`. One
   spec again and again is that spec; many specs at once are the platform.
2. The error name. `ApiError` with 404 means the spec, its project or its `tasks.md` was deleted or archived since the
   approval: nothing to do. 503 `unavailable` means the co-editing service could not take the change: check its
   alerts first. A database error points at the database ([database.md](../cloud/database.md)).
3. The dead jobs and their errors, without the payload's text:
   `select id, org_id, attempts, finished_at, left(last_error, 300) from jobs where kind = 'specs.activity.work_items.generate' and status = 'dead' order by finished_at desc limit 20`.
4. For one spec, compare its lines with its items (in a session allowed to read it, without copying the text into the
   ticket): `select number, status, pending_link, detached_at is not null as detached, task_ref->>'taskId' as task from work_items where spec_id = '<id>' order by number`.
   Items with `pending_link = true` are from a run that stopped before writing their `_Item:` lines.
5. Did a deploy happen in the last hour (platform-api, `@nexgile/spec-editor` or `@nexgile/spec-model`)?

## Mitigations

### Generating the items of one spec by hand

Once the cause is fixed, run the generation again for each spec the dead jobs name. A dead job does not run again by
itself. Ask the project's Owner, or an Editor, to open the spec's `tasks.md` and choose **Create work items** in the bar
above it, or to call `POST /api/v1/orgs/:orgId/specs/:specId/work-items/generate` with their own API token. This is
safe at any time: it makes items only for lines that have none, links the pending items of a stopped run, and answers
`{ created, linked }`. The **Create work items** bar shows how many lines have no item yet; with none, nothing is left
to do.

### Syncs failing

- One document failing every time: read its `sync_failed` lines' error. A document over its size limit or one the
  co-editing service refuses is a finding for SPC-10's owner (keep the document id). The items and the document stay as
  they are; people can still change both, and the sync catches up once it passes.
- Every document: the co-editing service is the usual cause. Follow [specs-collab-not-syncing.md](specs-collab-not-syncing.md);
  the syncs catch up on the next revision of each document, and the reconcile jobs are retried.
- After a deploy: roll it back.

It is over when no generation job has died for an hour and `specs_work_items_sync_failures_total` has not increased by
more than 5 in 15 minutes.

## When to escalate

- Generation jobs dying for more than an hour on many specs, or together with a co-editing page: raise to a page and
  call SPC-10's owner.
- An item made twice for one line (two items with the same `task_ref->>'taskId'` in one spec), or text of a document in
  a log line or metric label: that is a bug in SPC-10, not an outage; call the owner and keep the spec ids.
