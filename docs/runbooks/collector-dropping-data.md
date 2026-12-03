---
owner: OPS-04
last_reviewed: 2026-11-30
alerts: [CollectorDroppingData]
---
# Collector dropping data

Status: Draft (OPS-04 M1, #463). Alert: `CollectorDroppingData` (ticket), in `infra/observability/alerts/slo-api.yaml`.

## What it means

The OpenTelemetry Collector of the environment has failed to send, or refused, more than 1% of the spans, metric points
and log records it got, for 15 minutes (its own `otelcol_exporter_send_failed_*` and `otelcol_receiver_refused_*`
counters). Customers feel nothing: services never wait for telemetry (bounded queues; RUN-12's
`runner_telemetry_dropped_total` counts what runners drop on their side). But dashboards and alerts see less than
happens, so an alert may stay silent during this time, and logs of the period may be missing when someone needs them.

## Dashboard

Until OPS-04 M2's dashboards exist, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- What fails, by exporter: `sum by (exporter) (rate({__name__=~"otelcol_exporter_send_failed_.*"}[5m]))`.
- What is refused, by receiver: `sum by (receiver) (rate({__name__=~"otelcol_receiver_refused_.*"}[5m]))` (the
  `memory_limiter` refuses when the collector is near its memory limit).
- The queue: `otelcol_exporter_queue_size` against `otelcol_exporter_queue_capacity`.
- The runners' side: `sum(rate(runner_telemetry_dropped_total[5m])) by (signal)`.
- The collector's own lines: its container's log (locally `docker logs nexgile-dev-otel-1`).

## First 5 minutes

1. Which exporter fails: traces, metrics or logs? One exporter failing points at that store (or the backend's ingestion
   for it); all of them at the network or the backend's account.
2. Refusals: the `memory_limiter` refuses when the collector holds too much, usually because an exporter is slow and the
   queue is full. Look at the queue size.
3. The collector's log names the error: an HTTP 401 or 403 means the backend's credentials (rotated or expired), 429
   means the backend's ingestion limit, timeouts the network.
4. Did telemetry volume jump? A deploy that logs much more (debug lines turned on) or a metric with a new label that
   explodes its series.

## Mitigations

- **Credentials**: rotate the backend's ingestion key in the secret store and restart the collector (OPS-04 M2's deploy
  job).
- **The backend's ingestion limit**: lower the volume first (sampling, dropping debug lines in the collector), then ask
  for a higher limit.
- **A label that exploded**: find the metric with the most series and fix its labels in the service (OPS-04's label
  rules, docs/cloud/observability.md); the metrics tests should have caught it, so add the case there.
- **Memory**: raise the collector's memory and its `memory_limiter` together, never one without the other.

## When to escalate

- It lasts more than 2 hours, or an incident is going on while telemetry is lost: tell the incident lead that dashboards
  undercount; open an incident with the backend's support.
- Logs that OPS-07's retention promises are lost for longer than a day: tell OPS-07's owner.
