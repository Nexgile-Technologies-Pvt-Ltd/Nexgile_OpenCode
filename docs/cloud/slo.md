# Service-level objectives for the cloud and specs services

Status: OPS-04 M1 (#463). The targets are **Proposed**: chosen for the plan, not measured. Aryan confirms them in a
comment on #463 before the beta, and OPS-08's load results may change them. "Beta" applies from the first external user,
"GA" from general availability (OPS-10). Names of series are in [observability.md](observability.md#the-names-slos-and-alerts-use).

## Objectives

| SLI | How it is measured | Beta | GA | Window | Source on `main` |
|---|---|---|---|---|---|
| API availability | share of platform-api requests answered without a 5xx and within 10 s; 4xx (429 included), metrics scrapes and health checks left out | 99.5% | 99.9% | 30 days | `http_requests_total`, `http_request_duration_seconds` (recording rules `nexgile:api_errors:ratio_rate*`); OPS-04 M2 may read the load balancer's metrics instead |
| API latency | p95 and p99 of non-streaming endpoints (the gateway's WebSocket, scrapes and health checks left out) | p95 ≤ 300 ms, p99 ≤ 1 s | same | 7 days | `http_request_duration_seconds` |
| Gateway connect success | WebSocket upgrades to a running or wakeable workspace that complete the handshake within 10 s (401 and 403 left out) | 99.5% | 99.9% | 30 days | `gateway_upgrades_total{outcome}` (M2) |
| Gateway added latency | p95 of gateway receive to runner receive | ≤ 50 ms | ≤ 50 ms | 7 days | `gateway_relay_latency_seconds` (M2) |
| Task start, runner running | "Start task" accepted to the first session event at the client, p95 | ≤ 5 s | ≤ 3 s | 7 days | not on `main` (M2) |
| Task start, runner stopped | the same, p95 | ≤ 40 s | ≤ 30 s | 7 days | not on `main` (M2) |
| Runner wake time | wake requested to runner healthy and gateway-ready, p50 and p95 | ≤ 20 s and ≤ 45 s | ≤ 15 s and ≤ 30 s | 7 days | `gateway_wake_seconds`, platform-api's `runner_wake_seconds` (M2) |
| Runner create time | create to healthy, clone left out, p95 | ≤ 90 s | ≤ 60 s | 7 days | platform-api's `runner_start_seconds` (M2) |
| Task durability | started tasks that reach a recorded end state (finished, failed with a reason, stopped by a person) instead of being lost (no end state 24 h after the last event) | 99% | 99.9% | 30 days | not on `main` (M2) |
| Web app availability | synthetic GET of the app's `index.html` from 2 locations | 99.9% | 99.95% | 30 days | synthetic checks (M3) |
| Specs co-editing availability | minutes in which a synthetic two-client probe can connect and see its own edit relayed | 99.5% | 99.9% | 30 days | SPC-02 and synthetic checks (M3) |
| Specs edit propagation | edit by client A visible at client B, p95 | ≤ 500 ms | ≤ 300 ms | 7 days | SPC-02's `specs_collab_propagation_seconds` |
| Specs MCP endpoint availability | non-5xx share of MCP requests | 99.5% | 99.9% | 30 days | HND-01 |

`runner_start_seconds` and `runner_wake_seconds` are platform-api's (`job="nexgile-platform-api"`); the runner exports
series of the same names that measure its own process ([observability.md](observability.md#names-two-services-share)).

## Alerts

For each availability SLO, multi-window, multi-burn-rate alerts (Google's SRE workbook, "Alerting on SLOs",
https://sre.google/workbook/alerting-on-slos/), with the error budget `1 - target`:

| Alert | Burn rate | Long and short window | Budget spent | Severity |
|---|---|---|---|---|
| fast | 14.4 | 1 h and 5 min | 2% of the 30 days in 1 h | page |
| slow | 6 | 6 h and 30 min | 5% in 6 h | page |
| ticket | 1 | 3 days and 6 h | 10% in 3 days | ticket |

A burn rate of 14.4 for 1 hour spends 14.4 × 1 h / 720 h = 2% of a 30-day budget. Latency SLOs page when p95 is over the
target for 15 minutes. The rules are in `infra/observability/alerts/` ([observability.md](observability.md#alerts-as-code)):
M1 has API availability and latency; the others come with M2.

## Error-budget policy

While a 30-day budget is spent, only fixes and reliability work are deployed to production until it recovers. Aryan may
override in writing on the incident issue.
