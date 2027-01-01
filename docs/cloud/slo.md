# Service-level objectives for the cloud and specs services

Status: OPS-04 M1 and M2 (#463). The targets are **Proposed**: chosen for the plan, not measured. Aryan confirms them in a
comment on #463 before the beta, and OPS-08's load results may change them. "Beta" applies from the first external user,
"GA" from general availability (OPS-10). Names of series are in [observability.md](observability.md#the-names-slos-and-alerts-use).

## Objectives

| SLI | How it is measured | Beta | GA | Window | Source on `main` |
|---|---|---|---|---|---|
| API availability | share of platform-api requests answered without a 5xx and within 10 s; 4xx (429 included), metrics scrapes, health checks and the requests that go on to a customer's Git server behind a relay (`git.relay`) left out | 99.5% | 99.9% | 30 days | `http_requests_total`, `http_request_duration_seconds` (recording rules `nexgile:api_errors:ratio_rate*`); OPS-04 M2 may read the load balancer's metrics instead |
| API latency | p95 and p99 of non-streaming endpoints (the gateway's WebSocket, scrapes and health checks left out, and the time that a request waits because its caller asked for it, such as `waitFor=change`) | p95 ≤ 300 ms, p99 ≤ 1 s | same | 7 days | `http_request_duration_seconds` |
| Gateway connect success | WebSocket upgrades to a running or wakeable workspace that complete the handshake within 10 s (401 and 403 left out) | 99.5% | 99.9% | 30 days | `gateway_connects_total{result}` (opened, or failed when the runner went away before the handshake ended) and the upgrades that failed with a server error, `gateway_upgrades_total{outcome="error"}` (recording rules `nexgile:gateway_connect_errors:ratio_rate*`) |
| Gateway added latency | p95 of gateway receive to runner receive | ≤ 50 ms | ≤ 50 ms | 7 days | `gateway_relay_latency_seconds{direction="to_runner"}` |
| Task start, runner running | "Start task" accepted to the first session event at the client, p95 | ≤ 5 s | ≤ 3 s | 7 days | `gateway_task_start_seconds{runner_was="running"}`: a forwarded `sessions:sendMessage` to that session's first `session:event` back to the same browser, or a project chat message (`threads:sendMessage`) to the first `session:event` of the project's coordinator session (learned from the browser's `threads:getProject` answers; a project's first message, sent before it has one, is timed from the send to the first event of the coordinator the next answer names, and dropped after 10 minutes without one); `gateway_task_start_pending_oldest_seconds` for a task that never starts (a send still waiting to learn its coordinator is not in it) |
| Task start, runner stopped | the same, p95 | ≤ 40 s | ≤ 30 s | 7 days | `gateway_task_start_seconds{runner_was="stopped"}`: the connection woke the runner and sent the task within 2 s of the handshake, counted from the upgrade |
| Runner wake time | wake requested to runner healthy and gateway-ready, p50 and p95 | ≤ 20 s and ≤ 45 s | ≤ 15 s and ≤ 30 s | 7 days | `gateway_wake_seconds` (what a person waits for); platform-api's `runner_wake_seconds` and `runner_failures_total{reason}` for start failures |
| Runner create time | create to healthy, clone left out, p95 | ≤ 90 s | ≤ 60 s | 7 days | platform-api's `runner_start_seconds` |
| Task durability | started tasks that reach a recorded end state (finished, failed with a reason, stopped by a person) instead of being lost (no end state 24 h after the last event) | 99% | 99.9% | 30 days | the runner's turn ledger: `runner_turns_started_total` and `runner_turns_lost_total` (a turn with no end 24 h after its last event; recording rules `nexgile:task_lost:ratio_rate*`) |
| Web app availability | synthetic GET of the app's `index.html` from 2 locations | 99.9% | 99.95% | 30 days | the synthetic check `nexgile-web` (`probe_success`; recording rules `nexgile:web_errors:ratio_rate*`, `nexgile_synthetic_web_up`) |
| Specs co-editing availability | minutes in which a synthetic two-client probe can connect and see its own edit relayed | 99.5% | 99.9% | 30 days | SPC-02 and the co-editing probe (`nexgile_synthetic_specs_collab_up`; Specs launch page) |
| Specs edit propagation | edit by client A visible at client B, p95 | ≤ 500 ms | ≤ 300 ms | 7 days | SPC-02's `specs_collab_propagation_seconds` |
| Specs MCP endpoint availability | non-5xx share of MCP requests | 99.5% | 99.9% | 30 days | `http_requests_total{route="mcp.post"}` (HND-01; recording rules `nexgile:mcp_errors:ratio_rate*`) |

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
`slo-api.yaml`, `slo-gateway.yaml`, `slo-tasks.yaml`, `slo-runners.yaml` and `slo-specs.yaml` (M2), and the web app's
in `synthetics.yaml` (M3, from the synthetic check's runs as most locations see them). Co-editing availability comes with
the Specs co-editing probe, on the [Specs launch page](../launch/specs.md) until SPC-02 runs in staging. The burn-rate alerts use the beta targets; at general
availability OPS-10 changes the budget in each rule (`0.005` to `0.001`, `0.01` to `0.001`).

## Error-budget policy

While a 30-day budget is spent, only fixes and reliability work are deployed to production until it recovers. Aryan may
override in writing on the incident issue.
