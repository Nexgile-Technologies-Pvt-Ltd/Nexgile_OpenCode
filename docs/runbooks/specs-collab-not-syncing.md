---
owner: SPC-02
last_reviewed: 2026-11-30
alerts: [SpecsCollabFanoutDisconnected, SpecsCollabMaterializeFailing, SpecsCollabSchemaRejections]
---
# Documents not syncing

Status: Proposed with SPC-02 (#415). Alerts: `SpecsCollabFanoutDisconnected` (page), `SpecsCollabMaterializeFailing`
and `SpecsCollabSchemaRejections` (ticket), in `infra/observability/alerts/specs.yaml`. Also for support, when people
say a spec does not show each other's edits, keeps saying "Not saved yet", turns read-only, or the Markdown (export,
agents, the API's `…/markdown`) is behind the editor.

## What it means

- **Listener down** (`SpecsCollabFanoutDisconnected`): the instance's `LISTEN` connection is down
  (`specs.collab.listen_failed`, retried every 30 s; `specs.collab.fanout_reconnected` when it is back). Its rooms
  still read what other instances stored every 5 s, so edits made on other instances arrive late (up to 5 s) but are
  not lost.
- **Markdown copy not written** (`SpecsCollabMaterializeFailing`): see [The Markdown copy is behind](#the-markdown-copy-is-behind).
- **Schema rejections** (`SpecsCollabSchemaRejections`): see [Schema rejections](#schema-rejections).

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Propagation p95 (target 300 ms): `histogram_quantile(0.95, sum by (le) (rate(specs_collab_propagation_seconds_bucket{job="nexgile-platform-api"}[5m])))`.
- Fan-out: `specs_collab_fanout_connected` and the p95 of `specs_collab_fanout_latency_seconds` by instance.
- Closes and refusals: `sum by (code) (rate(specs_collab_closes_total[5m]))`, `sum by (reason) (rate(specs_collab_rejected_total[5m]))`.
- Load: `specs_collab_connections`, `specs_collab_rooms_open`, the p95 of `specs_collab_persist_latency_seconds`.
- Logs: the `specs.collab.closed` lines of the last hour grouped by `code` (and by `document_id` or `user_id` when one
  person or one document reported it; the lines carry ids, never text).

## First 5 minutes

1. Which alert, or which complaint? Start from the matching section below.
2. Group the `specs.collab.closed` lines by `code` and read the table below.
3. One instance or all? `specs_collab_fanout_connected` and the closes by instance.
4. Did a deploy happen in the last hour (web app or API)?

| Close code | Means | Do |
|---|---|---|
| 4401 | The ticket was refused (used, expired, another document or Origin) or the session was revoked, also between the ticket and the connection | Many at once: check `SPECS_COLLAB_ALLOWED_ORIGINS` and the web app's origin after a deploy, and the clocks; one person: they sign in again |
| 4403, 4404 | Access lost, or the document was deleted | Expected after a role change or a deletion (`specs.collab.rights_downgraded`; `reason = "since_ticket"`: it happened between the ticket and the connection); edits the person never got sent are offered to copy, in the page only |
| 4408 | No message for `SPECS_COLLAB_IDLE_CLOSE_SECONDS` | Normal for tabs left open; many at once: a proxy dropping idle sockets |
| 4409 | The document was approved (SPC-07) or the person turned read-only while typing; their unsent text is kept and shown | Expected; `specs.collab.locked_drop` names the document |
| 4413 | A message or the document over its size limit (`specs.collab.too_large`) | The document must shrink; `SPECS_MAX_DOCUMENT_BYTES` |
| 4422 | An update outside the schema (`specs.collab.update_rejected`, `reason = "schema"`) | See [Schema rejections](#schema-rejections) |
| 4429 | More messages than the rate allows | One client: a bug or a script; many: `SPECS_COLLAB_MESSAGES_PER_SECOND` |
| 4500 | The document's stored state cannot be read (`specs.collab.state_unreadable`, an error naming the document): it cannot be opened, and the browser stops trying and offers its Markdown | Data damage, not load: open an incident with the log line; the document's Markdown copy and its versions still download |
| 4503 | An instance shutting down, or updates it could not store for 60 s or 16 MiB | Shutdowns: expected during deploys; `specs.collab.buffer_exceeded`: [updates stored slowly](specs-collab-persist-slow.md) |
| 1006 | The network dropped the socket | Many at once from one instance: that instance or its load balancer |

Documents read-only for everyone, with the reason `feature_disabled`: someone turned `specs.coediting` off
([kill-switches.md](kill-switches.md#specscoediting)); `bun run admin flags history specs.coediting` says who and why.

## Mitigations

### Edits do not reach people on other instances

Check the database's connection limit and the instance's network to it; restart the instance if the listener does not
come back within a few minutes (SIGTERM stores what its rooms hold first). `specs.collab.fanout_read_failed` and
`specs.collab.fanout_poll_failed` are reads that failed and are tried again.

### The Markdown copy is behind

The edits are stored (`spec_document_updates`), but `spec_documents.markdown` is written from them 2 s after the
last edit and at most every 10 s. `specs.collab.materialize_failed` lines name the error: a database error is
retried after 10 s; a `SpecSerializeError` means the stored document has content the Markdown writer cannot write,
which is a bug of SPC-15's codec. Note the document id from the line, give it to the specs owners, and do not edit
the rows by hand.

### Schema rejections

More than 10 `reason = "schema"` rejections in 10 minutes (`specs.collab.update_rejected`, with `user_id` and the
CRDT client ids): usually a web app built with another schema than the API after a deploy (reload the web app, check
both versions); from one person or one client id only, possibly a hand-made client. The server never applies such an
update, so documents stay clean; follow the [security incident](security-incident.md) runbook if it looks deliberate.

### Turning editing off

OPS-16's `specs.coediting` turns every document read-only within 30 s
([kill-switches.md](kill-switches.md#specscoediting)); comments and suggestions keep working through their own routes.

## When to escalate

- The listener of an instance stays down for more than 10 minutes after a restart: raise the severity and call the
  owner of SPC-02.
- Edits reported lost (not only late), or a `SpecSerializeError` on more than one document: turn `specs.coediting` off
  and call the owner of SPC-02 (and of SPC-15 for the codec).
- Schema rejections that look deliberate: the [security incident](security-incident.md) runbook.
