---
owner: SPC-02
last_reviewed: 2026-11-30
alerts: [SpecsCollabPersistSlow, SpecsCollabBufferHigh]
---
# Co-editing updates stored slowly

Status: Proposed with SPC-02 (#415). Alerts: `SpecsCollabPersistSlow` (page) and `SpecsCollabBufferHigh` (page), in
`infra/observability/alerts/specs.yaml`.

## What it means

Every platform-api instance that has a document open stores its edits in a group commit every 50 ms: one
transaction per document that locks the document's row, inserts the updates into `spec_document_updates` and
notifies the other instances. `specs_collab_persist_latency_seconds` is the time of that transaction.

- **Persist slow**: its p95 has been over 200 ms for 5 minutes on an instance. People still see each other's edits
  at once (they are broadcast before they are stored), but the edits sit in the instance's memory for longer.
- **Buffer high**: the instance has held more than 8 MiB of updates it could not store for 2 minutes
  (`specs_collab_buffered_bytes`). At 16 MiB per instance (`SPECS_COLLAB_MAX_BUFFERED_BYTES`), or when a room's
  oldest update is 60 s old, the room closes its connections with 4503: the browsers keep their edits in IndexedDB
  and send them again after they reconnect, backing off from 1 s to 30 s. Nothing is lost while the browsers stay open.
- From 2 s after the first edit that could not be stored, each page with that document says "Nothing can be saved at the moment. What you
  write is kept on this device and saved as soon as that works again." in place of "Saved", until the database takes writes again.

It does not mean edits are lost: a browser keeps every edit until the server has stored it.

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Persist p95 by instance: `histogram_quantile(0.95, sum by (le, instance) (rate(specs_collab_persist_latency_seconds_bucket{job="nexgile-platform-api"}[5m])))`.
- Held back: `specs_collab_buffered_bytes`, and `rate(specs_collab_persist_failures_total[5m])` by instance.
- Load: `specs_collab_connections` and `specs_collab_rooms_open` by instance.
- The database: `histogram_quantile(0.95, sum by (le, name) (rate(db_query_duration_seconds_bucket[5m])))`,
  `db_pool_in_use` and `db_pool_waiting`.
- Logs: Loki `{service_name="nexgile-platform-api"} | event = "specs.collab.persist_failed"` (the error of each failed
  commit, never the update) and `| event = "specs.collab.buffer_exceeded"` (rooms that closed with 4503).

## First 5 minutes

1. One instance or all of them? All of them points at the database; one points at that instance (its CPU, its pool).
2. Are commits failing (`specs.collab.persist_failed`, `specs_collab_persist_failures_total`) or only slow?
3. The database (PostgreSQL panels or `pg_stat_activity`): long transactions, sessions waiting on a lock of
   `spec_documents` (a document's group commits wait for each other; something else holding that row, such as a long
   import or restore through `applyServerChange`, holds them all), CPU and I/O, connections near `max_connections`.
4. The instance's pool: `db_pool_in_use` at `DATABASE_POOL_MAX` with `db_pool_waiting` above 0 means requests and
   group commits queue for a connection.
5. Did a deploy happen in the last hour?

## Mitigations

- **The database is overloaded or failing over**: fix the database first. The rooms retry every 50 ms and store what
  they hold once writes work again; no step is needed on platform-api.
- **A long transaction holds a document's row**: find it in `pg_stat_activity` and end it with
  `select pg_cancel_backend(<pid>)` (then `pg_terminate_backend` if it does not stop); note what it was in the
  incident timeline.
- **One instance only (CPU or pool)**: take it out of the load balancer and restart it (SIGTERM stores what its rooms
  hold, then closes their connections with 4503; the clients reconnect to the other instances).
- **To stop new edits while the database recovers**: OPS-16's `specs.coediting` turns every document read-only within
  30 s ([kill-switches.md](kill-switches.md#specscoediting)).

It is over when the persist p95 is under 200 ms and `specs_collab_buffered_bytes` is 0 on every instance, and
`specs.collab.persist_failed` lines have stopped. Write in the incident timeline whether any room closed with 4503
(`specs.collab.buffer_exceeded`) and for how long.

## When to escalate

- Rooms closed with 4503 (`specs.collab.buffer_exceeded`) and the database is not back within 15 minutes: raise the
  severity; people cannot save.
- The database is healthy and commits are still slow: call the owner of SPC-02.
- Edits reported lost (not only late): treat it as data loss, turn `specs.coediting` off and call the owner of SPC-02.
