---
owner: OPS-04
last_reviewed: 2026-11-30
alerts: [ApiLatencyP95, ApiLatencyP99]
---
# API latency

Status: Draft (OPS-04 M1, #463). Alerts: `ApiLatencyP95` (page) and `ApiLatencyP99` (ticket), in
`infra/observability/alerts/slo-api.yaml`.

## What it means

platform-api's answers are slower than the API latency SLO (docs/cloud/slo.md): the 95th percentile of the last 5
minutes has been over 300 ms for 15 minutes (page), or the 99th over 1 s (ticket). The gateway's WebSocket route
(`workspaces.rpc`, open for minutes), metrics scrapes and health checks are left out, and so is the time that a request
waits because its caller asked for it (`waitFor=change` of a thread, a relay that asks for work: `waited_ms` in its log
line). People feel it as a slow web app:
lists that take seconds, buttons that seem to do nothing.

It does not mean requests fail; when they also time out (10 s), the availability alerts fire as well
([api-availability.md](api-availability.md)).

## Dashboard

Until OPS-04 M2's service overview exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- p95 overall: `histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket{job="nexgile-platform-api",route!~"metrics\\.scrape|health\\..*|git\\.relay|workspaces\\.rpc"}[5m])))`.
- p95 by route: the same with `sum by (le, route)`, then `topk(10, …)`.
- Database time: `histogram_quantile(0.95, sum by (le, name) (rate(db_query_duration_seconds_bucket[5m])))` (the
  slowest named queries) and `db_pool_waiting`.
- Requests in flight: `http_requests_in_flight`.
- A slow request's trace: Loki `{service_name="nexgile-platform-api"} | event = "request" | duration_ms > 1000`, then
  its `trace_id` in Tempo.

## First 5 minutes

1. Is it every route or a few? Run the p95-by-route query.
2. A few routes: are they waiting on the database? Compare with the slowest named queries; a query name points to the
   module that runs it.
3. Every route: look at `db_pool_waiting` (the pool is full), `http_requests_in_flight` (traffic grew) and the
   instances' CPU and memory (`process_resident_memory_bytes`).
4. Did a deploy happen in the last hour? A new query or a missing index often shows up as one route getting slower.
5. Is one organisation sending much more traffic than usual? Group the access lines by `org_id`.

## Mitigations

- **A slow query from a deploy**: roll back to the previous image (OPS-03's rollback once it is on `main`), then add the
  index or fix the query in a new change.
- **The database pool is full**: stop or slow heavy jobs (`jobs_queue_depth`), check long-running statements with the
  database provider's tools; do not raise the pool size above what the database allows.
- **More traffic than the instances can take**: scale platform-api out (the instance count in OPS-02's
  `infra/tofu` for the environment), if the database has headroom.
- **One organisation's traffic**: check its rate limits (`rate_limit_refusals_total`); OPS-13's limits decide what one
  organisation may send.

## When to escalate

- p95 stays over 300 ms for 30 minutes after a mitigation, or p95 passes 2 s: declare a SEV2 and page the second person.
- The availability alerts fire as well: follow [api-availability.md](api-availability.md) first.
