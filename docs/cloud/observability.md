# Observability conventions for the cloud and specs services

Status: OPS-04 M1 (#463). Decision D10 is [ADR 0010](../adr/0010-observability.md) (Proposed): OpenTelemetry for traces
and metrics, JSON logs, a collector per environment, a backend Aryan names. Everything here holds for every service of
the cloud and specs products; the issue that owns a service follows it (PLT-01's logger, RUN-12's runner, SPC-02's
co-editing service). SLOs are in [slo.md](slo.md), alert runbooks in [`docs/runbooks/`](../runbooks/README.md), the
local stack's telemetry in [local-stack.md](local-stack.md#local-telemetry---profileotel-ops-04).

## Where this departs from OPS-04's text

ADR 0010 settled three names the issues disagreed on, and this document follows the ADR:

| Topic | OPS-04's text | Here (ADR 0010) |
|---|---|---|
| The runner's service name | `nexgile-cloud-runner` | `nexgile-runner` (RUN-12, and the runner token audience `nexgile-runner:<workspaceId>`) |
| Durations of new histograms | milliseconds | seconds: `_seconds` in Prometheus names, unit `s` in OpenTelemetry, buckets in seconds |
| Field names | snake_case | snake_case (RUN-12 had proposed camelCase; it writes snake_case) |

The SLO names of step 1 (`nexgile.api.requests`, …) stay names for SLOs and alerts; the series they read keep their own
Prometheus names (table below). Alert rules are written in Prometheus rule format until D10 names the backend.

## Service names

| `service` / `service.name` | What | Owner |
|---|---|---|
| `nexgile-platform-api` | platform-api: the control plane, the specs API, the runner gateway, the MCP endpoint | PLT-01 |
| `nexgile-runner` | one per workspace (`nexgile.component` `egress-gateway` for its egress gateway process) | RUN-12 |
| `nexgile-coediting` | SPC-02's co-editing service, if it runs as its own deployable | SPC-02 |
| `nexgile-backup` | OPS-06's daily database dump job (`infra/dr/dump-job.ts`) and staging's weekly restore drill (`infra/dr/drill.ts`), scheduled jobs of their own image; they push OTLP, so their series carry `job="nexgile-backup"` | OPS-06 |

The names are `SERVICE_NAMES` in `@nexgile/shared/telemetry/log-schema`.

## Resource attributes

Every service's spans, metrics and log records carry:

| Attribute | Value |
|---|---|
| `service.name` | above |
| `service.version` | the git SHA (`NEXGILE_VERSION`) |
| `deployment.environment` | `NEXGILE_ENV`: `development`, `test`, `staging` or `production` (platform-api's tracer writes `deployment.environment.name`; the collector's Prometheus keeps both) |
| `cloud.region`, `host.id` | set by the collector's resource detection per environment (OPS-04 M2) |
| `nexgile.workspace_id`, `nexgile.runner_id` | the runner only: which workspace and runner instance (RUN-12) |

## Request attributes

Spans and log lines of a request carry ids, never names:

| Span attribute | Log field | What |
|---|---|---|
| `nexgile.org.id` | `org_id` | the organisation of the path (`:orgId`) or of a runner's credential |
| `nexgile.workspace.id` | `workspace_id` | the cloud workspace (the engine's own `workspace.id` stays the runner-local id; RUN-12 maps them) |
| `nexgile.spec_project.id` | (none) | platform-api's Specs routes: the spec project of the path, or of the spec or document read (SPC-01) |
| `nexgile.request.id` | `request_id` | the request id (`X-Request-Id`, accepted from the client when it matches `^[A-Za-z0-9-]{8,64}$`) |
| `enduser.id` | `user_id` | the person's account id, never an email address |
| `http.request.method`, `http.route`, `http.response.status_code` | `method`, `route`, `status` | the route template or route id, never the raw path with ids or the query string |

Since OPS-04 M1, platform-api's access line also carries `user_id` for a signed-in person, and `org_id` and
`workspace_id` from a route's path (`pathIdFields` in `apps/platform-api/src/http/bind-routes.ts`) or a runner's
credential. Since SPC-01 its request span carries `nexgile.org.id` and `nexgile.workspace.id` from the same path ids, and
a module adds its own through `RequestContext.spanAttributes`.

## Trace propagation

W3C `traceparent`: the web app sends it on every API call and on the gateway's WebSocket upgrade; platform-api continues
it (`parseTraceparent`, `apps/platform-api/src/observability/tracing.ts`); the gateway passes it to the runner (PLT-08),
whose RPC spans are its children (RUN-12). A log line's `trace_id` and `span_id` are its request's.

## The JSON log line

One JSON object per line on stdout, no other output. platform-api's line (PLT-01's logger,
`apps/platform-api/src/observability/logger.ts`):

```json
{"ts":"2026-12-01T10:00:00.000Z","level":"info","service":"nexgile-platform-api","env":"staging","version":"<sha>","msg":"POST workspaces.wake 202","event":"request","trace_id":"…","span_id":"…","request_id":"…","route":"workspaces.wake","method":"POST","status":202,"duration_ms":14.2,"org_id":"…","workspace_id":"…","user_id":"<account id>"}
```

| Field | Every line | Notes |
|---|---|---|
| `ts`, `level`, `service`, `env`, `version`, `msg` | yes | `level` is `debug`, `info`, `warn`, `error` or `fatal`; `env` is `NEXGILE_ENV` |
| `event` | named events | a dotted or snake_case name; `request` is the access line |
| `trace_id`, `span_id`, `request_id` | lines of a request | |
| `route`, `method`, `status`, `duration_ms` | the access line | exactly one access line per request, whatever its outcome (404, 405, 413, 401, a preflight, a handler that throws) |
| `org_id`, `workspace_id`, `user_id` | when known | ids only |
| `err` | error lines | `{ name, message, stack, code?, cause? }`, redacted |

The runner's line (RUN-12, `apps/cloud-runner/src/telemetry/logger.ts`) has the same top-level names plus `runner_id`
and `component`; a named event's own values sit under `fields`, so an event's `version` or `env` never overwrites the
line's own. Queries filter on the shared top-level names; a runner event's values are `fields.<name>`.

The fields every line carries and the access line's fields are `REQUIRED_LOG_FIELDS` and `ACCESS_LOG_FIELDS` in
`@nexgile/shared/telemetry/log-schema`; `checkLogLine` checks one line against them.

### Never logged

Email addresses, names, tokens, cookies, API keys, passwords, prompt or response text, tool inputs and outputs, file or
repository content, repository file paths, query strings and request or response bodies. Nexgile's own pipeline never
sets `NEXGILE_OTEL_LOG_CONTENT`.

The rules OPS-07 (data and privacy) holds every service to, in logs, spans and metrics alike:

- A log line or span names a person, organisation, workspace or request by its id (`user_id`, `org_id`,
  `workspace_id`, `request_id`), never by an email address or a name, and holds no prompt, file content, repository
  file path or token.
- A metric label never holds a person's or an organisation's id (see "Names and labels").
- The runner's export to the platform's collector (RUN-12) carries no content whatever the customer set:
  `NEXGILE_OTEL_LOG_CONTENT` and "Include prompt and tool content" apply only to the customer's own export
  (`telemetry-run.test.ts` runs every runner with the variable set and checks the operator's collector).
- Error reports follow "Error tracking" below.

How the services keep them out:

| | platform-api | runner |
|---|---|---|
| Headers | `redactSensitiveHeaders` (authorization, proxy-authorization, cookie, set-cookie, x-api-key) | not logged |
| Free text (message, error, every string field) | `redactSecretsInText` plus `nrb_`, `nrs_`, `ngp_`, `ngs_` → `[REDACTED]`; email addresses → `[REDACTED_EMAIL]` | its own rules → `[redacted:<rule>]`, email addresses → `[redacted:email]` |
| Credential-looking keys | `[REDACTED]` | `[redacted:key]` |
| Registered secret values | | `[redacted:registered]` |

An email address is masked wherever it appears (OPS-04's PII rule, `EMAIL_ADDRESS` in the log schema module, which the
logging tests and `scan-logs.ts` use too). `git@host:owner/repo` (an SSH remote), package versions (`hono@4.11.4`) and
image digests are not addresses. The collector deletes the attributes on the PII list and masks the same shapes again in
log text and in log and span attributes (`transform/mask` in the collector configuration).

### Checks

- `apps/platform-api/src/observability/__tests__/logging.test.ts`: every line a mix of requests writes passes
  `checkLogLine`; one access line per request; ids on the access line; no email, token, cookie or query string.
- `bun run test:platform` captures every line platform-api's test loggers write during the integration suite
  (`NEXGILE_LOG_CAPTURE_FILE`), then runs the same test over all of them (`NEXGILE_LOG_CAPTURE_CHECK`).
- `bun run infra/observability/scan-logs.ts [files or folders]` looks for email addresses, `ghs_`, `ghp_`, `gho_`,
  `github_pat_`, `sk-ant-`, `sk-`, `Bearer ` values and JWTs in any log files (JSON or text, `.gz` too) and prints where,
  never what. OPS-07 added the other secret shapes of `redaction.ts` (a secret after its name such as `password=…`,
  `Authorization: Basic …`, `AKIA…`, `xoxb-…`, a password in a URL), the chat content of the local stack and its suites
  (`infra/dev/seed/seed-content.ts`: the tests' prompts and the fake model's reply) and OPS-12's canary value.
- `--source local` (the default; `--env` is its older name) reads, without paths, `infra/.data/logs/`: each host
  service's output, Compose's `compose.log`, and platform-api's log lines and spans of the last `bun run test:platform`
  (`test-platform/platform-api.log` and `platform-api.traces.jsonl`; the test tracer writes each span it ends to
  `NEXGILE_TRACE_CAPTURE_FILE`). The seeded people's addresses (`…@acme.test`, `…@globex.test`) are allowed there only in
  the tools' output (the database, the mail server, the fake GitHub, the seeds); in `platform-api.log`, `runner.log`,
  `web.log`, `test-platform/` and any Nexgile service's JSON line or span, one is a finding. OPS-03's `stack` job
  (`.github/workflows/cloud-ci.yml`) runs it after the platform and isolation suites.
- `--source staging --since 24h` reads the backend's log store, which comes with OPS-04 M2; the nightly staging run over
  the last 24 hours is OPS-04's.

## Metrics

### Names and labels

- snake_case; counters end in `_total` and nothing else does.
- Durations in seconds: `_seconds`, buckets in seconds (at least one at a second or below, none over an hour). A gauge
  of a time is `_seconds` or `_timestamp`.
- A unit Prometheus would add a suffix for is in the name already (`s` → `_seconds`, `By` → `_bytes`, `1` → `_ratio`), so
  a metric pushed over OTLP has the same name in the backend; a 0-or-1 state has the unit `{state}`. (RUN-12 had
  `runner_up` and `runner_ready` at unit `1`; the local stack's Prometheus stored them as `runner_up_ratio` and
  `runner_ready_ratio`, so OPS-04 M1 changed them.)
- Labels never hold a person, session, thread, request, repository, organisation, workspace or runner id, an address, a
  path or a URL: those go in traces and log lines. A label's values are a known list or a code; anything else becomes
  `other` (the runner) or `unmatched` (platform-api's `route`).

Checked by `apps/platform-api/src/observability/__tests__/metrics.test.ts` (platform-api's catalogue, and a burst of
requests with ids in their paths), `apps/cloud-runner/src/telemetry/__tests__/metrics.test.ts` (the runner's catalogue)
and `scripts/__tests__/metric-catalogue.test.ts` (both, and the tables below).

### How they reach the backend

platform-api exposes Prometheus text on its internal listener (`GET /metrics`, behind `PLATFORM_METRICS_TOKEN`); the
collector scrapes it, so its series carry `job="nexgile-platform-api"`. Runners cannot be scraped (OPS-11's network rules
let only platform-api reach a runner): they push OTLP (RUN-12), cumulative, and their series carry
`job="nexgile-runner"` and `service_name="nexgile-runner"`.

### Names two services share

<!-- shared-metric-names:start -->
| Name | platform-api (`job="nexgile-platform-api"`) | runner (`job="nexgile-runner"`) |
|---|---|---|
| `runner_start_seconds` | a workspace's first runner instance to `running` (the platform's view, PLT-07) | the runner process's start to its first ready (RUN-12) |
| `runner_wake_seconds` | a wake or crash restart to `running` (PLT-07) | the process's start to serving after a wake (RUN-08) |
<!-- shared-metric-names:end -->

They measure different things with different buckets. Every query, recording rule, alert and dashboard on these names
selects the job; summing across both is wrong. `scripts/__tests__/metric-catalogue.test.ts` fails when a name is
registered by both services without a row here. Renaming the runner's two (to `runner_process_*`) is proposed on #463;
RUN-12's and RUN-08's issues fixed these names, so it is not done silently.

### The names SLOs and alerts use

The SLO names of OPS-04 step 1 and the series they read. "on main" rows are checked against the services' catalogues;
"not on main" rows against their absence, so this table goes stale loudly.

<!-- slo-metrics:start -->
| SLO name | Series | Labels | Status |
|---|---|---|---|
| `nexgile.api.requests` | `http_requests_total` | `route`, `method`, `status` | on main (PLT-01) |
| `nexgile.api.duration` | `http_request_duration_seconds` | `route`, `method` | on main (PLT-01) |
| `nexgile.gateway.connections` | `gateway_connections_open` | none | on main (PLT-08) |
| `nexgile.gateway.connect.duration` | `gateway_upstream_connect_seconds` | none (the outcome is `gateway_upgrades_total{outcome}`) | on main (PLT-08) |
| `nexgile.gateway.forward.duration` | `gateway_relay_latency_seconds` | `direction` (1 in 100 sampled) | on main (PLT-08 added it) |
| `nexgile.runner.state` | `runners_running` | `resource_class` (running only; a gauge per state comes with OPS-04 M2) | on main (PLT-07) |
| `nexgile.runner.wake.duration` | `gateway_wake_seconds`, `runner_wake_seconds` | none | on main (PLT-08, PLT-07) |
| `nexgile.runner.create.duration` | `runner_start_seconds` | none | on main (PLT-07) |
| `nexgile.jobs.dead` | `jobs_dead_total` | `kind` | on main (PLT-02) |
| `nexgile.task.start.duration` | `runner_task_start_seconds` | `runner_was` | not on main (OPS-04 M2, from the runner and the gateway) |
| `nexgile.task.lost` | `runner_tasks_lost_total` | none | not on main (OPS-04 M2 with RUN-08's durable tasks) |
| `nexgile.coediting.propagation.duration` | `specs_collab_propagation_seconds` | none | on main (SPC-02) |
| `nexgile.mcp.requests`, `nexgile.mcp.duration` | `mcp_requests_total`, `mcp_request_duration_seconds` | `tool` | not on main (HND-01) |
| `nexgile.email.sent`, `nexgile.email.outbox.pending` | `emails_sent_total`, `email_outbox_pending` | `template`, `result` | not on main (PLT-12) |
| `nexgile.storage.errors`, `nexgile.storage.bytes` | `storage_errors_total`, `storage_bytes` | `op`, `class` | on main (PLT-17) |
| `nexgile.backup.failures` | `backup_failures_total` | `kind` (`volume`, `volume_copy`, `volume_prune` from platform-api; `dump` from the dump job, `job="nexgile-backup"`) | on main (OPS-06 M1, the dump job M2) |
| `nexgile.backup.last_success_timestamp` | `backup_last_success_timestamp` | `kind` (`volume`, `volume_copy` from platform-api; `dump` from the dump job) | on main (OPS-06 M1, the dump job M2) |
| `nexgile.backup.volumes_overdue` | `backup_volumes_overdue` | none | on main (OPS-06 M1) |
| `nexgile.backup.copies_overdue` | `backup_copies_overdue` | none (workspaces whose home snapshot older than 26 h no copy in the backup region covers; the ticket `BackupCopiesOverdue`) | on main (OPS-06 M2) |
| `nexgile.backup.size_bytes` | `backup_size_bytes` | `kind` (`dump`) | on main (OPS-06 M2, the dump job) |
| `nexgile.backup.bucket_protected` | `backup_bucket_protected` | `kind` (`dump`; 1 while the bucket keeps versions under a 35-day compliance lock, the page `BackupBucketUnprotected` at 0) | on main (OPS-06 M2, the dump job) |
| `nexgile.dr.restore_seconds` | `dr_restore_seconds` | `kind` (`pitr`; the ticket `DrRestoreOverTarget` above 2 hours) | on main (OPS-06 M3, the weekly drill in staging) |
| `nexgile.dr.drill` | `dr_drill_last_success_timestamp`, `dr_drill_failures_total` | `kind` (`pitr`; the tickets `DrDrillOverdue` after 8 days, `DrDrillFailed`) | on main (OPS-06 M3, the weekly drill in staging) |
| `nexgile.capacity.running_runners` | `capacity_running_runners`, `capacity_max_running_runners` | none (the alert: running at 80 percent of the cap for 15 minutes) | on main (OPS-13) |
| `nexgile.capacity.rejected` | `capacity_rejected_total` | none | on main (OPS-13) |
| `nexgile.abuse.signals` | `abuse_signals_total` | `rule`, `action` (the alerts: mining pages, the other rules open a ticket) | on main (OPS-13) |
| `nexgile.abuse.detector.last_run` | `abuse_detector_last_run_timestamp`, `abuse_detector_last_success_timestamp`, `abuse_detector_enabled` | none (the alerts: no cycle for 15 minutes; a source failing for 10) | on main (OPS-13) |
<!-- slo-metrics:end -->

## Pipeline

- **Each environment** (OPS-04 M2): an OpenTelemetry Collector (contrib) per environment with `memory_limiter`, the PII
  `attributes` processor, masking and `batch`, receiving OTLP from services and runners (`RUNNER_OTLP_ENDPOINT`, which
  PLT-07 passes to runners as `NEXGILE_RUNNER_OTLP_ENDPOINT`) and scraping platform-api's internal `/metrics`, exporting
  to the D10 backend. Its configuration is `infra/observability/collector/<env>.yaml`, applied by a job in OPS-03's
  deploy workflow.
- **Locally** (M1): the `otel` profile, `bun run cloud:dev --profile=otel`, with `infra/observability/collector/local.yaml`
  ([local-stack.md](local-stack.md#local-telemetry---profileotel-ops-04)).

Services never wait for telemetry: exporters queue a bounded number of records and drop the rest, counted
(`runner_telemetry_dropped_total`; the collector's own `otelcol_exporter_send_failed_*`).

## Alerts as code

`infra/observability/alerts/*.yaml`, Prometheus rule format (Proposed until D10 names the backend; the local profile's
Prometheus and most backends read it). Every rule has:

- labels `severity` (`page` or `ticket`) and `owner` (the issue whose metric or behaviour it watches, for example
  `PLT-01`);
- annotations `title` (the row name of OPS-04's alert tables), `summary`, `description` and `runbook_url`
  (`docs/runbooks/<alert>.md`, with the five sections in [the runbooks' README](../runbooks/README.md));
- for a rule whose metric's issue is not on `main` yet: labels `enabled: "false"` and `waits_for: <issue>`. The deploy
  job (M2) leaves those rules out; the issue that adds the metric turns its rule on and adds its runbook.

Checks: `scripts/__tests__/runbook-links.test.ts` (owner, severity, title, runbook file and sections, unique names) and,
with Docker, `promtool check rules` and the unit tests in `infra/observability/alerts/tests/` (`promtool test rules`).

M1 has the rules of the API availability and latency SLOs, PLT-01's 5xx ticket and the collector's drops; the other rows
of OPS-04 step 4 come with M2, in the backend's format once D10 is decided.

## Error tracking

Server-side exceptions go to the error tracker D10's ADR names (Sentry is the default) through
`beforeSend` in `apps/platform-api/src/observability/error-tracking.ts`: request headers as the desktop scrubs them
(cookie, authorization and API key headers replaced), no request body, cookies, query string or client address (the URL
keeps its path), the user as `{ id }` only, and messages, exception values, breadcrumbs and extra data through the
logger's redaction. OPS-07 step 7 adds: no query string anywhere (the `Referer` header and a breadcrumb's `url`, `from`
and `to` are cut before `?` or `#`; a breadcrumb's `query`, `http.query`, `http.fragment` and `query_string` are
dropped) and no local variables (every stack frame's `vars`, in exceptions and threads). Error events are kept 90 days
(docs/privacy/data-inventory.md). An event it cannot read is dropped, never sent as it is. Wiring the tracker comes with M2.
