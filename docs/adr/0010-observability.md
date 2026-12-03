# 0010. Observability for the cloud services

- Status: Accepted
- Date: 2026-12-03
- Decision: D10
- Decided by: Aryan (owner), delegated to dev209 on 2026-12-02
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/378#issuecomment-7362878164

## Context

The cloud services (platform-api, the gateway, one runner per workspace, the co-editing service) need logs, metrics, traces and error reports that cross services, plus SLOs and alerts (OPS-04). What the repository has on `cc05c931`:

- The desktop app exports OpenTelemetry logs, traces and metrics over OTLP/HTTP when a person turns it on (`docs/opentelemetry.md`, `packages/shared/src/config/storage/open-telemetry.ts`, `packages/server-core/src/telemetry/agent-activity-telemetry.ts`).
- The exporter is our own: `packages/shared/src/telemetry/otlp/exporter.ts`, exported as `@nexgile/shared/telemetry/otlp`, a batching OTLP/HTTP exporter for logs, traces and delta sum metrics with a bounded queue (no gauges or histograms).
- No OpenTelemetry SDK is a direct dependency; the `@opentelemetry/*` entries in `bun.lock` come through `@sentry/node` 10.36.0.
- The desktop app reports crashes to Sentry only with consent (`apps/electron/src/main/crash-reporting.ts`; `PRIVACY.md` names Sentry as a processor).

The implementing issues disagree on three names, which this ADR settles: the runner's service name (`nexgile-runner` in RUN-12, `nexgile-cloud-runner` in OPS-04), the case of log fields (`traceId` in RUN-12, `trace_id` in PLT-01 and OPS-04), and duration units (seconds in PLT-01's and RUN-08's Prometheus metrics, milliseconds in OPS-04's new histograms).

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| OpenTelemetry traces and metrics with JSON logs, through an OpenTelemetry Collector per environment | Instrumentation in each service; a collector to run; a backend account | Vendor-neutral signals; traces that cross platform-api, gateway and runner with W3C `traceparent`; the backend can change without code changes | Cardinality mistakes raise cost; our exporter lacks histograms, so services expose Prometheus text or add the SDK |
| A vendor agent and SDK | The vendor's agent on every host and its SDK in every service | Dashboards and alerts out of the box | Lock-in in the code; another subprocessor with access to logs |
| Logs only | Structured logs and log-based alerts | Least work | No latency distributions or cross-service traces; SLOs are hard to measure |

## Recommendation

OpenTelemetry and JSON logs for the cloud services; the desktop keeps its existing opt-in OTLP export and Sentry crash reports. The shared conventions:

| Topic | Convention |
|---|---|
| Logs | One JSON object per line on stdout; the snake_case fields of PLT-01's logger (`STANDARD_FIELDS` in `apps/platform-api/src/observability/logger.ts`: `ts`, `level`, `service`, `env`, `version`, `msg`, `event`, `trace_id`, `span_id`, `request_id`, `route`, `method`, `status`, `duration_ms`, `org_id`, `workspace_id`, `user_id`), plus `runner_id` in the runner; no secrets, tokens, prompts, file contents or email addresses (OPS-04 owns the schema; RUN-12's runner logger uses the same names) |
| Service names | `nexgile-platform-api`, `nexgile-runner` (as in RUN-12 and the runner token audience `nexgile-runner:<workspaceId>`), `nexgile-coediting` |
| Traces | OTLP/HTTP with W3C `traceparent` from the browser request through platform-api and the gateway to the runner; resource attributes `service.name`, `service.version`, `deployment.environment` |
| Metrics | Prometheus text on each service's internal listener (PLT-01 `/metrics`, RUN-12), scraped by the collector, plus OTLP sums; durations in seconds with a `_seconds` suffix in Prometheus names and unit `s` in OpenTelemetry; no person, session, thread or repository id as a label |
| Exporter | The repository's `OtlpExporter` first; where a service needs histograms or gauges over OTLP, add the OpenTelemetry JS SDK with exact versions (Apache-2.0) and record them here. Recorded: RUN-12 added gauges, explicit-bucket histograms and cumulative sums to the exporter's own model (`packages/shared/src/telemetry/otlp/model.ts`), so the runner needs no SDK |
| Collection | An OpenTelemetry Collector (contrib distribution) per environment; locally the `otel` profile of the stack (OTLP 4318, Grafana 3300, OPS-04) |
| Errors | Server errors to Sentry with the same scrubbing rules as the desktop app; the backend, paging tool, status page and synthetic checks are named by Aryan (OPS-04) |

An unreachable collector never slows a service: export is batched, bounded and dropped after retries, as the existing exporter does.

## Decision

Accepted, approved by Aryan, with these named services (all independent of the cloud D2 picks):

- Backend: Grafana Cloud (metrics in Mimir, logs in Loki, traces in Tempo), one stack for staging and one for production; the same query languages and promtool rule format as the local `otel` profile.
- Errors: Sentry, with the desktop's scrubbing rules.
- Paging: Grafana IRM in the same Grafana Cloud account.
- Synthetic checks: Grafana Cloud Synthetic Monitoring (k6 scripted and browser checks).
- Status page: Atlassian Statuspage, outside every production cloud.
- Retention: logs 30 days, traces 14 days, metrics 13 months.

## Consequences

- OPS-04 uses `nexgile-runner` and seconds for its new metrics, and RUN-12 uses snake_case log fields, so one query works across services.
- The backend and error-tracking accounts, retention (OPS-04 proposes logs 30 days, traces 14 days, metrics 13 months) and the on-call tools wait for Aryan; everything else can be built and run in the local stack.
- The new subprocessors appear on OPS-14's page, and OPS-07 sets what may be collected.

## Issues this unblocks

PLT-01, RUN-12, OPS-04.

## Until accepted

OpenTelemetry for traces and metrics, JSON logs. Use the conventions table above and the local `otel` profile; name no paid backend until this ADR is accepted.

## How to revisit

Look at this again when Aryan names the backend and error tracker, if the cost of telemetry exceeds OPS-08's budget, or if the repository's exporter must be replaced by the OpenTelemetry SDK everywhere. A change gets a new ADR that supersedes this one.
