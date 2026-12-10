---
owner: OPS-04
last_reviewed: 2026-12-10
alerts: [GatewayAddedLatencyP95]
---
# Gateway added latency

Status: Draft (OPS-04 M2, #463). Alert: `GatewayAddedLatencyP95` (page), in `infra/observability/alerts/slo-gateway.yaml`.

## What it means

The gateway's p95 time from receiving a browser message to sending it to the runner has been over 50 ms for 15 minutes
(`gateway_relay_latency_seconds{direction="to_runner"}`, 1 message in 100 timed, PLT-08). People feel typing in a
terminal or an editor lag, and agent output arriving in bursts. It is the gateway's own time, not the runner's or the
network's.

## Dashboard

The gateway dashboard's forward latency panel. In Explore:

- p95 by direction: `histogram_quantile(0.95, sum by (le, direction) (rate(gateway_relay_latency_seconds_bucket{job="nexgile-platform-api"}[15m])))`.
- Per instance: the same `by (le, instance)`.
- Load: `gateway_connections_open`, `sum by (direction) (rate(gateway_bytes_total[5m]))`, and the instances' memory
  (`process_resident_memory_bytes`).

## First 5 minutes

1. One instance or all? Run the per-instance query.
2. One instance: its connection count and memory against the others; a hot instance holds too many connections.
3. All instances: did traffic grow (`gateway_messages_total`), or did a deploy change the relay?
4. Is the event loop busy with something else on the same process (slow API requests at the same time, the API
   latency alerts)?

## Mitigations

- **One hot instance**: drain it (scale out, then restart it; connections reconnect within seconds and spread).
- **Load on every instance**: scale platform-api out; the gateway holds no state of its own.
- **A deploy**: roll back with OPS-03's `cloud-rollback.yml`.

## When to escalate

- p95 over 250 ms, or connections closing 4107 (`runner_too_slow`, `browser_too_slow`) at the same time: SEV2, page the
  second person.
- It persists after scaling out: call the owner of PLT-08.
