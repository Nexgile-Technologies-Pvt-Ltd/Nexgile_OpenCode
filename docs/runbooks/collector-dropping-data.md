---
owner: OPS-04
last_reviewed: 2026-12-10
alerts: [CollectorDroppingData]
---
# Collector dropping data

Status: Draft (OPS-04 M1, #463). Alert: `CollectorDroppingData` (ticket), in `infra/observability/alerts/slo-api.yaml`.

## What it means

The OpenTelemetry Collector of the environment has failed to send, failed to queue (its sending queue was full), or
refused more than 1% of the spans, metric points and log records it got, for 15 minutes (its own
`otelcol_exporter_send_failed_*`, `otelcol_exporter_enqueue_failed_*` and `otelcol_receiver_refused_*` counters, added
up per counter by the recording rules `nexgile:otelcol_lost:rate15m` and `nexgile:otelcol_sent:rate15m`). Customers feel nothing: services never wait for telemetry (bounded queues; RUN-12's
`runner_telemetry_dropped_total` counts what runners drop on their side). But dashboards and alerts see less than
happens, so an alert may stay silent during this time, and logs of the period may be missing when someone needs them.

## Dashboard

**Nexgile: service overview**, row **Telemetry pipeline** (locally `http://127.0.0.1:3300`): what the collector sent
by signal, what it lost (failed sends, queue full, refused), its queue against the queue's capacity, and what runners
dropped. To look closer, use Explore, one counter at a time (`rate()` drops the metric name, so a `__name__` regex over
several counters fails once they have the same labels, as they do in production, where one exporter and one OTLP
receiver carry all three signals):

- What fails, by signal: `sum by (exporter) (rate(otelcol_exporter_send_failed_spans_total[5m]))`, and the same with
  `_metric_points_total` and `_log_records_total`; `otelcol_exporter_enqueue_failed_*` for what the full queue dropped.
- What is refused, by receiver: `sum by (receiver) (rate(otelcol_receiver_refused_log_records_total[5m]))`, and the same
  with `_spans_total` and `_metric_points_total` (the `memory_limiter` refuses when the collector is near its memory
  limit).
- The queue: `otelcol_exporter_queue_size` against `otelcol_exporter_queue_capacity`.
- The runners' side: `sum(rate(runner_telemetry_dropped_total[5m])) by (signal)`.
- The collector's own lines: its container's log (locally `docker logs nexgile-dev-otel-1`).

## First 5 minutes

1. Which signal fails: spans, metric points or log records? One failing points at that store (Tempo, Mimir or Loki, or
   the backend's ingestion for it); all of them at the network or the backend's account.
2. Refusals: the `memory_limiter` refuses when the collector holds too much, usually because an exporter is slow and the
   queue is full. Look at the queue size.
3. The collector's log names the error: an HTTP 401 or 403 means the backend's credentials (rotated or expired), 429
   means the backend's ingestion limit, timeouts the network.
4. Did telemetry volume jump? A deploy that logs much more (debug lines turned on) or a metric with a new label that
   explodes its series.

## Mitigations

- **Credentials**: rotate the backend's ingestion key in the secret store and restart the collector (`kubectl rollout
  restart daemonset/nexgile-otel-collector --namespace nexgile-observability`; docs/cloud/observability.md).
- **The backend's ingestion limit**: lower the volume first (sampling, dropping debug lines in the collector), then ask
  for a higher limit.
- **A label that exploded**: find the metric with the most series and fix its labels in the service (OPS-04's label
  rules, docs/cloud/observability.md); the metrics tests should have caught it, so add the case there.
- **Memory**: raise the collector's memory and its `memory_limiter` together, never one without the other.

## When to escalate

- It lasts more than 2 hours, or an incident is going on while telemetry is lost: tell the incident lead that dashboards
  undercount; open an incident with the backend's support.
- Logs that OPS-07's retention promises are lost for longer than a day: tell OPS-07's owner.
