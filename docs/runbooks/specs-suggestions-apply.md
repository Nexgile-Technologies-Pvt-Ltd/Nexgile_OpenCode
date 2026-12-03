---
owner: SPC-04
last_reviewed: 2026-12-02
alerts: [SpecsSuggestionsApplyFailing]
---
# Suggestions not applied

Status: Proposed with SPC-04 (#446). Alert: `SpecsSuggestionsApplyFailing` (ticket), in
`infra/observability/alerts/specs.yaml`.

## What it means

Accepting or rejecting a suggestion on a spec document (one, or up to 500 at once) runs one server change through
SPC-02's `applyServerChange` and updates the suggestion records in the same transaction. When the change cannot be
stored, everything is rolled back: the suggestions stay pending, the document is unchanged, and the person sees "This
change could not be applied. Try again." with Retry (`503 unavailable`). `specs_suggestions_apply_failures_total`
counts these, and each one logs `specs.suggestion.apply_failed` with the suggestion ids, the document id and the error
name (never a text).

It does not mean anything was half applied or lost: a retry decides the same suggestions once the change can be
stored. It is also not about suggestions that are outdated or already decided (those are 409 answers, not failures).

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Failures by instance: `sum by (instance) (increase(specs_suggestions_apply_failures_total{job="nexgile-platform-api"}[10m]))`.
- Decisions that went through: `sum by (decision) (rate(specs_suggestions_decided_total[5m]))`.
- Co-editing storage, which a decision goes through: `histogram_quantile(0.95, sum by (le, instance) (rate(specs_collab_persist_latency_seconds_bucket[5m])))`,
  `rate(specs_collab_persist_failures_total[5m])` and `specs_collab_buffered_bytes`.
- Logs: Loki `{service_name="nexgile-platform-api"} | event = "specs.suggestion.apply_failed"` (the document id and
  `error_name`), then `| event = "specs.collab.persist_failed"` and `| event = "specs.collab.materialize_failed"` for the
  same document and minutes.

## First 5 minutes

1. Are SPC-02's alerts firing as well (`SpecsCollabPersistSlow`, `SpecsCollabBufferHigh`,
   `SpecsCollabFanoutDisconnected`)? Then the co-editing storage is the cause: follow
   [specs-collab-persist-slow.md](specs-collab-persist-slow.md) or [specs-collab-not-syncing.md](specs-collab-not-syncing.md) first.
2. One document or many? Group the `specs.suggestion.apply_failed` lines by `document_id`. Many documents point at the
   database or an instance; one document points at that document.
3. The `error_name`: a database error (`PostgresError`, a connection or timeout error) points at the database; an
   error from the editor's schema (`RangeError`, `TypeError`, `SuggestionTargetError`) points at the document's content.
4. For one document: its last updates (`select id, source, source_ref, created_at from spec_document_updates where
   document_id = '<id>' order by id desc limit 20`) and whether its room is open on an instance that is unhealthy.
5. Did a deploy happen in the last hour (a web app or API built with another document schema)?

## Mitigations

- **The co-editing storage or the database is failing**: fix that first (the SPC-02 runbooks). Nothing needs to be
  done for the suggestions: people retry and the decisions go through.
- **One instance**: take it out of the load balancer and restart it; its rooms store what they hold and the clients
  reconnect elsewhere.
- **One document keeps failing on a schema error**: note the document id and error in the ticket for SPC-04's owner.
  The suggestions can still be decided one at a time (a bulk decision fails as a whole when one of its suggestions
  does), or the document's owner can withdraw or reject the suggestion that fails.
- **Agents flood a document while decisions fail**: OPS-16's `specs.agent_drafting` stops new agent suggestions
  ([kill-switches.md](kill-switches.md#specsagent_drafting-specsrun_in_cloud-specsautomations)).

It is over when `specs_suggestions_apply_failures_total` has not increased for 10 minutes and the people who reported
it could decide their suggestions.

## When to escalate

- Failures on every instance for more than 30 minutes, or together with an SPC-02 page: raise to a page and follow the
  co-editing runbooks.
- A suggestion decided twice, a document changed while the decision answered 503, or text of a suggestion in a log or
  a notification: that is a bug in SPC-04, not an outage; call the owner of SPC-04 and keep the request ids.
