---
owner: OPS-04
last_reviewed: 2026-11-30
alerts: [ApiAvailabilityBudgetBurnFast, ApiAvailabilityBudgetBurnSlow, ApiAvailabilityBudgetBurnTicket, ApiServerErrors]
---
# API availability

Status: Draft (OPS-04 M1, #463). Alerts: `ApiAvailabilityBudgetBurnFast` and `ApiAvailabilityBudgetBurnSlow` (page),
`ApiAvailabilityBudgetBurnTicket` and PLT-01's `ApiServerErrors` (ticket), in `infra/observability/alerts/slo-api.yaml`.

## What it means

platform-api is failing more of its requests than the API availability SLO allows (docs/cloud/slo.md): a request fails
when it is answered with a 5xx or takes more than 10 s. 4xx answers (429 included), metrics scrapes and health checks do
not count. The beta target is 99.5% over 30 days, so the error budget is 0.5% of requests.

- **Fast burn** (page): over the last hour and the last 5 minutes the failure rate was more than 14.4 times the budget
  rate. At that pace the month's budget is gone in about two days. Something broke recently: a deploy, the database, a
  dependency.
- **Slow burn** (page): more than 6 times the budget rate over 6 hours and 30 minutes. A steady problem, often one route
  or one organisation's traffic.
- **Ticket**: the budget is being spent at the SLO's rate for 3 days. Nothing urgent; plan reliability work.
- **`ApiServerErrors`** (ticket, PLT-01): more than 1% 5xx answers for 5 minutes.

It does not tell you whether the gateway's WebSocket connections fail (the gateway SLO does) or whether the web app loads
(the synthetic checks do, OPS-04 M3's `nexgile_synthetic_web_up`).

## Dashboard

Until OPS-04 M2's SLO overview dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Failure ratio by window: `nexgile:api_errors:ratio_rate5m`, `…_rate1h`, `…_rate6h`.
- Which routes fail: `topk(10, sum by (route, status) (rate(http_requests_total{job="nexgile-platform-api",status=~"5.."}[5m])))`.
- Slow routes: `histogram_quantile(0.99, sum by (le, route) (rate(http_request_duration_seconds_bucket{job="nexgile-platform-api"}[5m])))`.
- The failing requests' lines: Loki `{service_name="nexgile-platform-api"} | event = "request" | status >= 500`, then
  `| request_id = "<id>"` for one request; its trace is the line's `trace_id` in Tempo.

## First 5 minutes

1. Acknowledge the page and say in the incident channel that you are looking ([incident-response.md](incident-response.md)).
2. Was there a deploy in the last hour? Look at the deploy history (OPS-03's deploy job, and the deploy markers on the
   graphs once OPS-04 M2 has them). If the failures started with it, roll back (below).
3. Is it every route or a few? Run the "which routes fail" query.
   - Every route, status 503: platform-api cannot reach a dependency. Check `/readyz` on each instance
     (`checks.database`, `checks.object_storage`) and the `db_pool_waiting` and `db_pool_in_use` metrics.
   - Every route, status 500: read the `request_failed` lines (`event = "request_failed"`, with `err`) for the common
     error.
   - One route or a few: note the route ids; the owner is the issue that defined the route
     (`packages/platform-client/src/schemas/`).
4. Is it one organisation? Group the failing access lines by `org_id`. One organisation's traffic failing is still an
   incident for that customer (SEV2), not a platform-wide one.
5. Are they slow rather than failing? If the failure ratio is high but 5xx are few, requests time out at 10 s: go to
   [api-latency.md](api-latency.md).

## Mitigations

- **A bad deploy**: roll back to the previous image (OPS-03's rollback once its deploy job is on `main`; until then
  redeploy the previous image digest by hand); the error budget policy (docs/cloud/slo.md) then stops feature deploys
  until the budget recovers.
- **Database unavailable or the pool full** (`db_pool_waiting` above 0, `db_unavailable` or `db_pool_timeout` lines):
  check the database's own health with the provider; stop heavy jobs if the job queue is behind
  (`jobs_queue_depth`); scale platform-api down rather than up when the database's connections are the limit.
- **Object storage down** (`checks.object_storage` failing, `storage` errors): requests that need it fail; nothing to
  do on our side but tell customers (status page) and follow the provider's status.
- **One route failing**: if the route can be turned off with a kill switch (OPS-16, [kill-switches.md](kill-switches.md)), do it; else roll back.
- **One organisation**: look for a rate limit or quota misconfiguration (`rate_limit_refusals_total`,
  `quota_refusals_total{limit}`, `quota_stops_total`; `PLATFORM_QUOTA_STOPS=off` stops automatic quota stops,
  [usage-and-quotas.md](../cloud/usage-and-quotas.md)) before touching anything shared.

## When to escalate

- The fast burn pages and the cause is not clear in 15 minutes: declare a SEV2 (SEV1 if the API is down for everyone)
  and page the second person on the rota.
- Data may have been written wrongly or exposed (for example another organisation's data in an answer): start
  [security-incident.md](security-incident.md).
- A failing route belongs to an issue with an owner: tell that owner in the incident channel with the route id and a
  `request_id`, never a full log line.
