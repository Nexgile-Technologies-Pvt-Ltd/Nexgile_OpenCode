---
owner: OPS-04
last_reviewed: 2026-12-10
alerts: [SpecsEditPropagationP95]
---
# Specs edit propagation

Status: Draft (OPS-04 M2, #463). Alert: `SpecsEditPropagationP95` (page), in
`infra/observability/alerts/slo-specs.yaml`. Edits that do not arrive at all, or a listener that is down, are
[specs-collab-not-syncing.md](specs-collab-not-syncing.md); saving that is slow is
[specs-collab-persist-slow.md](specs-collab-persist-slow.md).

## What it means

People editing a spec together see each other's edits late. `specs_collab_propagation_seconds` (SPC-02) times an
update from the moment its first instance received it to the moment it was sent to the last other connection,
across instances included (the update is stored and announced with `NOTIFY`, and the other instances' rooms send it
on). The SLO (docs/cloud/slo.md) is p95 under 500 ms; this has been over it for 15 minutes.

It does not mean edits are lost: they arrive, late. Typing alone in a spec does not count (only rooms with more than
one connection are measured).

## Dashboard

The Specs dashboard and the SLO overview. In Explore:

- `histogram_quantile(0.95, sum by (le, instance) (rate(specs_collab_propagation_seconds_bucket{job="nexgile-platform-api"}[10m])))`:
  one instance or every instance?
- Storing: `histogram_quantile(0.95, sum by (le) (rate(specs_collab_persist_latency_seconds_bucket[10m])))` (an update is
  announced after it is stored, so slow storing is slow propagation).
- The database: `db_pool_waiting`, the slow query names ([database.md](database.md)).
- Instance load: the event loop lag and CPU of the platform-api instances; open collaboration connections per instance.

## First 5 minutes

1. One instance or all? One instance: that instance is overloaded or its `LISTEN` connection reconnects in a loop
   (`specs.collab.listen_failed` lines; [specs-collab-not-syncing.md](specs-collab-not-syncing.md)). Its rooms fall
   back to reading every 5 s, which shows as propagation of up to 5 s.
2. Storing slow too (`SpecsCollabPersistSlow` firing)? Then the cause is the database: follow
   [specs-collab-persist-slow.md](specs-collab-persist-slow.md).
3. One large document or organisation? A very large room (many connections, big updates) can be slow on its own;
   group the `specs.collab.*` lines by `document_id`.
4. A platform-api deploy in the last hour, or more instances than usual (a scale-out spreads one room's connections
   over more instances, so more updates cross instances)?

## Mitigations

- **One instance overloaded**: take it out of the load balancer and restart it; its connections reconnect to the others
  and resume from the stored updates.
- **The database slow**: the steps of [database.md](database.md) and
  [specs-collab-persist-slow.md](specs-collab-persist-slow.md).
- **Co-editing itself is harming the service**: `specs.coediting` ([kill-switches.md](kill-switches.md)) turns every
  editor read-only within 30 s; only for damage, not for slowness.

## When to escalate

- p95 over 2 s for 15 minutes, or edits not arriving at all: SEV2, page the second person and call the owner of
  SPC-02.
- Edits lost (a person's text gone after it showed as saved): SEV1, the owners of SPC-02 and SPC-06; turn co-editing
  off and restore the documents from their versions ([kill-switches.md](kill-switches.md), `specs.coediting`).
