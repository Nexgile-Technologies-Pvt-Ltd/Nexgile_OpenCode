---
owner: OPS-04
last_reviewed: 2026-12-10
alerts: [GatewayConnectBudgetBurnFast, GatewayConnectBudgetBurnSlow, GatewayConnectBudgetBurnTicket, GatewayRunnerDisconnects]
---
# Gateway connect success

Status: Draft (OPS-04 M2, #463). Alerts: `GatewayConnectBudgetBurnFast`, `GatewayConnectBudgetBurnSlow` (page),
`GatewayConnectBudgetBurnTicket` and PLT-08's `GatewayRunnerDisconnects` (ticket), in
`infra/observability/alerts/slo-gateway.yaml`. The gateway itself is described in
[runner-gateway.md](../cloud/runner-gateway.md).

## What it means

Connections from the web app (and the desktop app's token connections) to running or woken workspaces are failing
faster than the gateway connect SLO allows (99.5% over 30 days, docs/cloud/slo.md). A failure is a handshake the
gateway took to the runner that the runner did not answer, refused or dropped (`gateway_connects_total{result="failed"}`,
closed 4103 or 1011), or an upgrade that ended in a 5xx (`gateway_upgrades_total{outcome="error"}`). People see
"Could not connect" or a workspace that keeps reconnecting. Refusals before the upgrade (401, 403, 429) and a stopped or
starting workspace (4101, 4102) are not failures here.

## Dashboard

The gateway dashboard (`infra/observability/dashboards/gateway.json`): connections, connect results, close codes and
forward latency. In Explore:

- Failed share: `nexgile:gateway_connect_errors:ratio_rate5m`.
- Failures by close code: `sum by (code) (rate(gateway_closes_total{job="nexgile-platform-api"}[5m]))`.
- The failed handshakes' log lines: Loki `{service_name="nexgile-platform-api"} | event="gateway_upstream_failed"`
  (fields `reason`, `close_code`, `runner_instance_id`, `workspace_id`).

## First 5 minutes

1. Is it every workspace or a few? Group `gateway_upstream_failed` lines by `workspace_id`. A few: their runners are the
   problem (go to step 4). Many: the gateway or the network to the runners.
2. The `reason` field: `timeout` or `refused` (the runner does not answer: network, OPS-11's rules, the runner host),
   `handshake_refused` with `runner_error_code` (the runner refuses the token: signing keys, clock), `tls_ca_unreadable`
   (the gateway's `RUNNER_TLS_CA_FILE`), `not_json` (a runner version mismatch).
3. Did a deploy of platform-api or of the runner image happen in the last hour (the deploy markers on the dashboard)?
4. For a few workspaces: `runner_ready` and `runner_up` of their runners (`instance` is the runner id), and
   [runner-tickets.md](runner-tickets.md#runner-not-ready).
5. 5xx upgrades: the `request` lines with status 500 of route `workspaces.rpc`, and their `trace_id` in Tempo.

## Mitigations

- **A deploy**: roll back with OPS-03's `cloud-rollback.yml` to the previous release.
- **Signing keys or clock** (`handshake_refused`, `runner_error_code` `AUTH_FAILED`): check the JWKS the runners fetch
  ([secrets-and-keys.md](../cloud/secrets-and-keys.md)); a key rotated less than a minute ago settles by itself.
- **The network to runners**: check OPS-11's rules and the runner hosts; stop new wakes with the kill switch
  `cloud.tasks.start` if the hosts are overloaded ([kill-switches.md](kill-switches.md)).
- **One runner**: restart it by stopping and starting the workspace (`POST .../workspaces/:id/stop`, then `/start`).

### Gateway 4103 closes

The ticket `GatewayRunnerDisconnects`: open connections closed 4103 (the runner went away while the workspace should
run) at more than 3 times the hour's average. Group `gateway_connection_closed` lines with `close_code` 4103 by
`runner_instance_id`: one runner is a crash (its `runner_crashed` lines, [runner-start.md](runner-start.md)); many at
once is a runner host or the network between the gateway and the runners.

## When to escalate

- The fast burn fires and the failed share is over 10%: declare a SEV2 (a major feature degraded) and page the second
  person.
- Every connection fails: SEV1, follow [incident-response.md](incident-response.md).
- Runners refuse tokens after a key rotation: call the owner of PLT-09 (keys) and PLT-08 (gateway).
