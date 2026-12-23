---
owner: SPC-08
last_reviewed: 2026-12-02
alerts: [SpecsChecksStopped]
---
# Spec checks stopped

Status: Proposed with SPC-08 (#502). Alert: `SpecsChecksStopped` (ticket), in `infra/observability/alerts/specs.yaml`.

## What it means

The checks routes (`GET /api/v1/orgs/:orgId/specs/:specId/checks` and `GET /api/v1/orgs/:orgId/documents/:documentId/checks`)
run `runSpecChecks` on a document's stored Markdown in a worker thread of platform-api, at most 2 s a run. A run that
takes longer is stopped (its thread is ended and a new one started), the call answers 503 `unavailable` with
`Retry-After: 5`, and nothing is kept. `specs_checks_runs_stopped_total` counts these, and each one logs
`specs.checks.stopped` with the document ids, the size in bytes and the time (never the text). The alert fires when
more than 10 runs are stopped in 15 minutes.

The counter also counts the runs over a spec's API contracts (DSI-1, [api-contracts.md](../specs/api-contracts.md)):
checks and comparisons of OpenAPI and AsyncAPI files of up to 2 MB, on two threads of their own, at most 10 s a run. A
stopped one logs `specs.contracts.stopped` with the contract's id, and its call answers 503 (a check then says that the
contract was not checked). Their kill switch is `specs.contracts`
([kill-switches.md](kill-switches.md#specscontracts)); it stops new contracts and changes, not the reading of those there.

What people feel: little. The Checks tab of the web app runs the same checks in the browser and still shows them; only
the credential warnings (`SPEC_SECRET`), which the server adds, are missing for those documents. Agents that read the
route (SAG-01, HND-01) get no checks for those documents until a run finishes.

It does not mean the API is slow for everyone: the runs are on their own threads (two by default), and a stopped run
never holds a request for PLT-01's 30 s. It is also not a lost edit: the checks only read.

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Stopped runs: `sum(increase(specs_checks_runs_stopped_total{job="nexgile-platform-api"}[15m]))`, and by instance
  `sum by (instance) (increase(specs_checks_runs_stopped_total[15m]))`.
- Runs and cache: `sum by (result) (rate(specs_checks_cache_total[5m]))` (a miss is a run).
- Request time of the routes: `histogram_quantile(0.95, sum by (le, route) (rate(http_request_duration_seconds_bucket{route=~"specs.checks.get|specs.document.checks"}[5m])))`.
- Logs: Loki `{service_name="nexgile-platform-api"} | event = "specs.checks.stopped"` (`document_ids`, `size_bytes`,
  `duration_ms`), and `| event = "specs.checks.unavailable"` for threads that failed rather than ran long.

## First 5 minutes

1. One document or many? Group the `specs.checks.stopped` lines by `document_ids`. The same ids again and again point at
   those documents; many different ids point at the instance.
2. For one document: its size (`size_bytes`; product and steering documents are at most 256 KB, others 512 KB) and its
   front matter (`select left(markdown, 2000) from spec_documents where id = '<id>'` in a session allowed to read it,
   without copying the text into the ticket). Front matter over 16 KB, or full of `&anchor`/`*alias` chains, is
   refused as too complex by the checks themselves; anything else that is slow is a finding for SPC-08's owner.
3. For many documents on one instance: its CPU (`process_cpu_seconds_total`) and event loop delay; a busy or throttled
   instance stops runs that would finish elsewhere.
4. Did a deploy happen in the last hour (a change of `@nexgile/spec-model`'s checks or analysis)?

## Mitigations

- **One crafted or unusual document**: nothing must be done at once: every call for it answers 503 quickly and costs
  2 s of one thread. Note the document id in the ticket for SPC-08's owner. If its calls crowd out the others
  (`specs.checks.unavailable` with reason `busy`), the project's owner can delete the document (restorable for 30 days).
- **One instance**: take it out of the load balancer and restart it.
- **Every instance after a deploy**: roll the deploy back; the checks of the previous version finish in time.
- **Agents call the route in a loop on a document that is stopped every time**: the 60 calls a minute a person hold
  them; OPS-16's `specs.agent_drafting` stops agent drafting altogether
  ([kill-switches.md](kill-switches.md#specsagent_drafting-specsrun_in_cloud-specsautomations)).

It is over when `specs_checks_runs_stopped_total` has not increased by more than 10 in 15 minutes.

## When to escalate

- Stopped runs on every instance for more than 30 minutes, or together with `ApiLatencyP95`: raise to a page and
  follow [api-latency.md](api-latency.md).
- Text of a document in a log line, a metric label or an answer of the route beyond what a finding quotes: that is a
  bug in SPC-08, not an outage; call the owner of SPC-08 and keep the request ids.
