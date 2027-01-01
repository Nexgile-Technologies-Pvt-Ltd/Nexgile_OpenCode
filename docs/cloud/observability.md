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
| `cloud.provider`, `cloud.region` | set by each environment's collector (OPS-04 M2: its `resource_detection` reads them from the pod's `OTEL_RESOURCE_ATTRIBUTES`), never over a value the sender set; `k8s.namespace.name`, `k8s.pod.name`, `k8s.container.name` on log lines read from the pods |
| `nexgile.workspace_id`, `nexgile.runner_id` | the runner only: which workspace and runner instance (RUN-12) |
| `service.instance.id` | the runner only (OPS-04 M2): the runner instance id, `<runner id>:<component>` for a sidecar such as the egress gateway; every runner pushes the same metric names over OTLP, so this keeps one series per runner in Prometheus-style backends instead of the runners overwriting each other |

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

Since OPS-04 M2 (`apps/web/src/shell/traceparent.ts`): every platform call of the web app carries a fresh `traceparent`
header, and every connect and reconnect to a cloud workspace a fresh `traceparent` query parameter (a browser cannot set
headers on a WebSocket upgrade; `WsRpcClient`'s `urlForAttempt`). The gateway takes the header, else the parameter
(`upgradeTraceparent`), starts its `gateway.connection` span as that trace's child, and opens the runner connection with
`traceparent: 00-<trace id>-<connection span id>-01`, so a workspace's runner spans hang under the gateway's connection
span in the same trace. A malformed or all-zero value starts a new trace. The ids are random and carry nothing about the
person or the page. The gateway's own lines for a connection (`gateway_connection_opened`, `gateway_connection_closed`,
a relay or wake failure) carry that trace's `trace_id`, the connection span's `span_id` and the upgrade's `request_id`,
so a Loki query `| trace_id="<id>"` finds them from the trace.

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
| `waited_ms` | the access line of a request that waited | how long it waited because its caller asked for it (a thread's `waitFor=change`, a shared chat that is open, a relay that asks for work). `duration_ms` and `http_request_duration_seconds` leave it out: `onPurpose` in `apps/platform-api/src/http/waited.ts` |
| `org_id`, `workspace_id`, `user_id` | when known | ids only |
| `err` | error lines | `{ name, message, stack, code?, cause? }`, redacted |

The runner's line (RUN-12, `apps/cloud-runner/src/telemetry/logger.ts`) has the same top-level names plus `runner_id`
and `component`; a named event's own values sit under `fields`, so an event's `version` or `env` never overwrites the
line's own. Queries filter on the shared top-level names; a runner event's values are `fields.<name>`.

The fields every line carries and the access line's fields are `REQUIRED_LOG_FIELDS` and `ACCESS_LOG_FIELDS` in
`@nexgile/shared/telemetry/log-schema`; `checkLogLine` checks one line against them.

### A page that broke in a browser

When a page of the web app breaks, no request has failed, so no line says so. The page then tells the service itself
(`me.broken_page`), and the log has one line, level `error`, with the `event` `page_broke`:

| Field | Says |
|---|---|
| `request_id` | the number that the person reads on the page ("If it keeps happening, give this reference to support"), and that "Report a problem" in the Help menu puts into the email |
| `page` | the page as the app calls it, such as `/o/:orgSlug/studio`, never its address |
| `mistake` | the kind of the error, such as `TypeError`, never its words: they can quote what stands on the page |
| `at` | the place in the files of the build, and up to two places from where it was called; `release` names the build |
| `stands` | `true`: the page is still there, and something in it did nothing. Nobody has read a number then |

In an installation of a company's own the line goes always: it stays with that company. In Nexgile's cloud it goes only
when the person has said yes to reports of crashes. The same mistake is told once by each page that is open, ten different ones at
most. The Runtime has the same for the pages of its Console ([log.md](../agents/log.md#from-a-number-to-the-line)).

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
| The path of a file in a repository | not logged | the checkout's folder stays, the rest is `[redacted:path]` |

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
  `web.log`, `test-platform/` and any Nexgile service's JSON line or span, one is a finding. OPS-03's `stack` jobs
  (`.github/workflows/cloud-ci.yml`) run it after the platform and isolation suites.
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
| `nexgile.api.duration` | `http_request_duration_seconds` | `route`, `method` | on main (PLT-01); without the time that a request waited because its caller asked for it (LST-4) |
| `nexgile.gateway.connections` | `gateway_connections_open` | none | on main (PLT-08) |
| `nexgile.gateway.connect.duration` | `gateway_upstream_connect_seconds` | none (the outcome is `gateway_upgrades_total{outcome}`) | on main (PLT-08) |
| `nexgile.gateway.forward.duration` | `gateway_relay_latency_seconds` | `direction` (1 in 100 sampled) | on main (PLT-08 added it) |
| `nexgile.runner.state` | `runners_running`, `runners_by_state` | `resource_class` (running only); `state` (every lifecycle state but deleted) | on main (PLT-07, OPS-04 M2) |
| `nexgile.runner.wake.duration` | `gateway_wake_seconds`, `runner_wake_seconds` | none | on main (PLT-08, PLT-07) |
| `nexgile.runner.create.duration` | `runner_start_seconds` | none | on main (PLT-07) |
| `nexgile.runner.line` | `runners_line_waiting`, `runners_line_oldest_wait_seconds`, `runners_line_wait_seconds` | `kind` (the last one only: chat, draft, review, run, test, automation, session, studio, cloud, cowork, reading, pull_request) | on main (TIM-4, [the line](workspaces-and-runners.md#the-line)) |
| `nexgile.data.questions` | `data_questions_total`, `data_question_seconds`, `data_question_read_bytes_total` | `system` (the kind of database); `state`, `reason` (the first one only) | on main (PRV-4); which source it was stands in the record of questions, never in a label |
| `nexgile.data.across` | `data_across_questions_total`, `data_across_question_seconds`, `data_across_together_seconds`, `data_together_processes`, `data_together_waiting` | `state`, `reason` (the first one only) | on main (PRV-4): questions in the names of the company map, and the closed processes that put rows together |
| `nexgile.data.sources` | `data_sources`, `data_connections_open`, `data_connections_waiting` | `system`; `state` (the first one only: ready, away, refused, choose, confirm, checking, paused) | on main (PRV-4); `data_sources` is sampled by each worker every minute, so rules take `max by (system, state)` |
| `nexgile.data.turns` | `data_turns_total`, `data_turn_wait_seconds`, `data_source_work_seconds_total`, `data_sources_slow` | `kind` (person, program), `outcome` (the first one only: taken, late, away, hour, people_only, gone, stopped); `system` (the last one only) | on main (ACR-9): who stood in line at a source over all instances, and how long the sources worked for us |
| `nexgile.data.clock` | `data_clock_late_seconds`, `data_clock_answers_total` | `state` (the second one only: sent, waiting, left_out, failed) | on main (PRV-4) |
| `nexgile.company_map.drafts` | `company_map_drafts`, `company_map_draft_late_seconds`, `company_map_drafts_ended_total` | `state` | on main (PRV-4) |
| `nexgile.jobs.dead` | `jobs_dead_total` | `kind` | on main (PLT-02) |
| `nexgile.task.start.duration` | `gateway_task_start_seconds`, `gateway_task_start_pending_oldest_seconds` | `runner_was` (`running`, or `stopped`: the connection woke the runner and the send waited on it, counted from the upgrade) | on main (OPS-04 M2, at the gateway) |
| `nexgile.task.lost` | `runner_turns_started_total`, `runner_turns_lost_total` | none (a turn cut off by a runner restart is lost when no later turn of its session finished within 24 h) | on main (OPS-04 M2, the runner's turn ledger) |
| `nexgile.runner.handshakes` | `runner_handshakes_total`, `runner_trust_record_mismatches_total` | `result`, `reason` | on main (OPS-04 M2, from RUN-01's and RUN-05's log events) |
| `nexgile.db.server` | `db_server_connections`, `db_server_max_connections`, `db_server_database_size_bytes`, `db_server_storage_limit_bytes`, `db_server_start_time_seconds`, `db_server_in_recovery` | none (every api instance samples the server every 30 s; rules take `max()`) | on main (OPS-04 M2) |
| `nexgile.coediting.propagation.duration` | `specs_collab_propagation_seconds` | none | on main (SPC-02) |
| `nexgile.mcp.requests`, `nexgile.mcp.duration` | `mcp_requests_total`, `mcp_tool_calls_total`, `mcp_tool_duration_ms` | `method`, `status`; `tool`, `outcome`, `client_kind`; `tool` | not on main in OPS-04's catalogue: HND-01 serves them on `/metrics`, but `mcp_tool_duration_ms` is in milliseconds, against the catalogue's seconds, so `platformMetricCatalogue` leaves HND-01's metrics out |
| `nexgile.email.sent`, `nexgile.email.outbox.pending` | `emails_sent_total`, `email_outbox_pending`, `email_outbox_oldest_seconds` | `template`, `result` | on main (PLT-12; the oldest due message's age added by OPS-08) |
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
| `nexgile.cost.daily` | `nexgile_environment_cost_daily_usd` | `env` (the environment's cost of the last whole day from the billing export; the ticket `EnvironmentCostAnomaly` above 150 percent of the 7 days before) | not on main: the series comes from the billing export (#580 D); the rule is on main (OPS-08) |
<!-- slo-metrics:end -->

## Pipeline

- **Each environment** (OPS-04 M2): an OpenTelemetry Collector (contrib) per environment,
  `infra/observability/collector/staging.yaml` and `production.yaml` (the same file but for the environment's name; a
  test keeps them in step). One pod per node receives OTLP over HTTP on 4318 from platform-api and the runners
  (`RUNNER_OTLP_ENDPOINT`, which PLT-07 passes to runners as `NEXGILE_RUNNER_OTLP_ENDPOINT`), scrapes the internal
  `/metrics` of the platform-api and knowledge-extract pods on its node (HTTPS with the internal CA and
  `PLATFORM_METRICS_TOKEN`), and reads the JSON lines of those pods and the runners from `/var/log/pods`. Before
  anything leaves: `memory_limiter` (80% of the pod's memory), the environment's resource attributes, the PII
  `attributes` processor, masking, `transform/runner_ids` (a runner's `nexgile.workspace_id` onto its points) and
  `batch`; then one exporter to Grafana Cloud's OTLP gateway (D10) with a bounded queue (1,000 batches) and retries
  that end after 5 minutes. The account's values come from the pod's environment and mounted files, never from the
  file. The staging collector itself waits for the AWS account (#580, section A).
- **In the cluster**: OpenTofu's `otel-collector` module (`infra/tofu/modules/otel-collector`, wired into
  `envs/staging` and `envs/production`) makes what needs more than the deploy's rights: the namespace
  `nexgile-observability` (Pod Security `privileged`, for the read-only `/var/log/pods` mount; warn and audit at
  `restricted`), the service account and a cluster role that may only read pods, the Pod Identity role
  `nexgile-<env>-otel-collector`, and the SecretProviderClass that mounts its three secrets as files in
  `/etc/nexgile-otelcol/secrets/`: `GRAFANA_CLOUD_OTLP_TOKEN`, `PLATFORM_METRICS_TOKEN` and `INTERNAL_TLS_CERT` (the
  collector trusts the internal listener's certificate and its chain). The deploy applies the rest with each release
  (`apply.ts collector`, `collector/kubernetes.ts`): the ConfigMap with `<env>.yaml`, the DaemonSet (the pinned
  `otel/opentelemetry-collector-contrib` image, every node, root with every capability dropped and a read-only root
  file system, 512 MiB), the Service senders reach on their own node (`internalTrafficPolicy: Local`) and a
  NetworkPolicy that admits OTLP from platform-api's, knowledge-extract's and the runners' namespaces only. The
  environments pass the Service's address to platform-api (`OTEL_EXPORTER_OTLP_ENDPOINT`, `RUNNER_OTLP_ENDPOINT`) and
  to runner-hosts' egress rule, and api-service's NetworkPolicy lets the collector's pods reach the internal listener.
- **Backend outage** (step 2's "backend unreachable for 10 minutes"): `bun run
  infra/observability/collector/outage-check.ts` runs staging's configuration against the local stack, with only its
  cluster ties swapped (`outageCollectorConfig`: OTLP on 127.0.0.1:14318, platform-api's internal listener and log file,
  a fake Grafana Cloud). It loads platform-api with requests, stops the fake backend for 10 minutes and checks that
  platform-api's p95 stays within 10% of before, that `otelcol_exporter_send_failed_*` and `_enqueue_failed_*` show
  the loss, that sending resumes, and that the collector's memory stays bounded. Start the stack with
  `NEXGILE_OTEL_ENABLED=1 OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:14318 PLATFORM_LOG_FORMAT=json bun run
  cloud:dev` first.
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
  job (M2) leaves those rules out; the issue that adds the metric turns its rule on and adds its runbook;
- for a rule another system raises (the error tracker, the cloud provider's audit events): `enabled: "false"` and
  `delivered_by: sentry` or `cloudwatch`. It is written here so the alert tables, the runbooks and the checks have
  every row in one place; the ruler never loads it;
- optionally `hours: business`: Alertmanager pages for it only from 09:00 to 21:00 IST (D10's on-call hours) and holds it
  until then otherwise (BillingEventsFailed).

Log rules are LogQL in the Loki ruler's format, in `infra/observability/alerts/logs/` (`count_over_time` of a log
event, by the fields that name who or what); the same labels and annotations, checked by the same checker. They read
the fields platform-api and the runner write into each JSON line, which the collector's `filelog` receiver parses into
attributes and Loki keeps as structured metadata (`| event="authz_denied"`).

Checks: `bun run infra/observability/check-alerts.ts` and `scripts/__tests__/runbook-links.test.ts` (owner, severity,
title, runbook file and sections, unique names, `delivered_by` and `waits_for`) and, with Docker, `promtool check
rules` and the unit tests in `infra/observability/alerts/tests/` (`promtool test rules`; every PromQL file has one,
covering each rule that pages and the ticket rules whose expressions are more than a threshold).

M1 has the rules of the API availability and latency SLOs, PLT-01's 5xx ticket and the collector's drops. M2 adds the
rest of step 4: the gateway, task, runner and Specs SLOs (`slo-*.yaml`), the "Other alerts" rows
(`infrastructure.yaml`), every PLT row (`platform.yaml`, `logs/platform-logs.yaml`) and every RUN row (`runners.yaml`),
each with its runbook in `docs/runbooks/`. Rows that already had a rule from their own issue keep it (for example
OPS-13's `RunnersNearCapacity`, PLT-18's `sso.yaml`, HND-01's `specs-mcp.yaml`).

### Routing and the drill

`infra/observability/rules.ts` turns the rule files into what a ruler loads: every rule with `enabled: "false"` is left
out (a group left empty goes too), everything else as it is. `infra/observability/alertmanager/alertmanager.yaml` is the
routing: `enabled="false"` to nobody (the second lock), `severity="page"` to the paging receiver at once, one
notification per alert, repeated hourly (with `hours="business"` only from 09:00 to 21:00 IST), `severity="ticket"` to
the ticket receiver grouped by alert name and owner, and an SLO's page holds back that SLO's ticket.
`alertmanager/config.ts` fills in the two receivers' addresses (https only, plain http only on a loopback address); in
staging and production they are the Grafana IRM integrations' (owner-only, #580), read from the deploy's environment.

`bun run infra/observability/drill/drill.ts [--report <file>]` is the local stand-in for a page reaching on-call. With
Docker it starts Prometheus, Loki's ruler and Alertmanager (pinned images) on loopback ports, loads every rule that is on
with `for` capped at 30 seconds, scrapes a fake exporter whose series (`drill/scenario.ts`) are one outage that makes
every page rule true, pushes the log lines that trip the log rules, and waits until each page rule has arrived at the
drill's page receiver (or, outside 09:00 to 21:00 IST, is held by its business-hours route). It fails on a rule that
never arrives, an alert at the wrong receiver or a rule that cannot be evaluated, and prints a table of the pages with the
seconds each took. `infra/observability/__tests__/alert-drill.test.ts` checks its inputs without Docker (every page
rule is named by the scenario, the routes, the receivers) and, with the Alertmanager image, runs `amtool check-config`
and `amtool config routes test`.

### Applying

`bun infra/observability/apply.ts <command> --env staging|production` is what the deploy job runs after the smoke
tests (staging on every deploy, production on promotion; the step is a `cloud-deploy.yml` change for Aryan, #580 F). Each
environment has a Grafana Cloud stack of its own (D10, #580 D), so a staging deploy never touches production's rules.

| Command | What it does |
|---|---|
| `collector` | `kubectl apply --server-side` of the collector's ConfigMap, DaemonSet, Service and NetworkPolicy (above), then waits up to 10 minutes for every node's pod; the pods roll when the configuration or a setting changes. |
| `rules` | Every group `rules.ts` loads, into the metrics ruler (Mimir) for `alerts/*.yaml` and the log ruler (Loki) for `alerts/logs/*.yaml`, one namespace per file (`nexgile-slo-api`, `nexgile-platform-logs`). A group that left its file and the namespace of a file that is gone are deleted after the others are written; namespaces not starting `nexgile-` are left alone. Each `runbook_url` becomes a link to the runbook at the deployed commit. An unchanged group is not sent again. |
| `alertmanager` | `alertmanager.yaml` with the two Grafana IRM addresses, into Mimir's Alertmanager (when it differs). |
| `dashboards` | The folder `nexgile`, then each `dashboards/*.json` with `overwrite`; a `nexgile-` dashboard in that folder that left the repository is deleted. |
| `statuspage` | Production only: the status page ([below](#status-page)): email subscriptions on, each component of `statuspage/components.js` (added when missing, its description kept), and the incident templates made from [comms-templates.md](../runbooks/comms-templates.md) (added when missing). It never deletes anything and never sets a status; a template that differs is reported, as Statuspage's API cannot change one. Two components of one name stop it before any write. |
| `synthetics` | The checks of `synthetics/checks.ts` into Synthetic Monitoring ([below](#synthetic-checks)): each script with the environment's web origin written in, and the two certificate checks of the app's and the frames site's origins; in production also `nexgile-statuspage`, the status page updater bundled with the page's id and production's Alertmanager. A check whose script, target, locations or settings changed is updated, an unchanged one is not sent, and a `nexgile-` check that left the repository is deleted. A location Synthetic Monitoring does not have stops it before any write. |
| `annotate-deploy` | The deploy marker: an annotation tagged `deploy` and the environment, "Deploy of <commit> to <env>", which every dashboard shows. |
| `all` | The seven above, in that order; staging has no `statuspage` (`--manifest deploy/manifests/<sha>.json` names the release; else `GITHUB_SHA`). |
| `runner-alerts` | Exit 1 naming each rule of `alerts/runners.yaml` and `alerts/slo-runners.yaml` that fired in the last `--since` (default 24h), from the `ALERTS` series the ruler writes; exit 0 when none did. `deploy.ts runner-promote` runs it before every wake moves to the canary runner image. |

`--dry-run` reads the backend and prints what would change, writing nothing (the collector's objects go to `kubectl apply
--dry-run=server`). Exit 1 when the backend refuses (its answer
printed with every token cut out), 2 for a missing setting. The settings are the GitHub environment's secrets and
variables, never in the repository:

| Setting | What |
|---|---|
| `NEXGILE_OBS_OTLP_URL`, `NEXGILE_OBS_OTLP_USER` | The stack's OTLP gateway and instance id, the collector's `GRAFANA_CLOUD_OTLP_ENDPOINT` and `_INSTANCE_ID` (its token is `GRAFANA_CLOUD_OTLP_TOKEN` in the secret store) |
| `NEXGILE_OBS_MIMIR_URL`, `NEXGILE_OBS_MIMIR_USER` | The stack's Prometheus endpoint and instance id (also its Alertmanager's tenant) |
| `NEXGILE_OBS_LOKI_URL`, `NEXGILE_OBS_LOKI_USER` | The stack's Loki endpoint and instance id |
| `NEXGILE_OBS_ALERTMANAGER_URL` | The stack's Alertmanager endpoint |
| `NEXGILE_OBS_TOKEN` (secret) | An access policy token with `metrics:read`, `rules:read`, `rules:write`, `alerts:read`, `alerts:write` |
| `NEXGILE_OBS_GRAFANA_URL`, `NEXGILE_OBS_GRAFANA_TOKEN` (secret) | The stack's Grafana and a service account token with the Editor role |
| `NEXGILE_ALERTS_PAGE_WEBHOOK_URL`, `NEXGILE_ALERTS_TICKET_WEBHOOK_URL` (secrets) | The Grafana IRM integrations' webhook addresses |
| `NEXGILE_OBS_SM_URL`, `NEXGILE_OBS_SM_TOKEN` (secret) | The stack's Synthetic Monitoring API and an access token of it |
| `NEXGILE_STAGING_DOMAIN`, `NEXGILE_PRODUCTION_DOMAIN`, `NEXGILE_STAGING_FRAMES_DOMAIN`, `NEXGILE_PRODUCTION_FRAMES_DOMAIN` | The deploy job's own: `synthetics` makes the web origin from `appUrl` of `infra/deploy/environments/<env>.json`, and the frames origin from its `framesUrl` |
| `NEXGILE_STATUSPAGE_PAGE_ID`, `NEXGILE_STATUSPAGE_TOKEN` (secret) | Production only: the page's id and a Statuspage API key (`statuspage`, and the updater `synthetics` uploads). `NEXGILE_STATUSPAGE_URL` changes the API's address, `https://api.statuspage.io/v1`, for the local check only |

`infra/observability/__tests__/apply.test.ts` runs every command against a fake stack (the rulers' config API,
Alertmanager's, Grafana's folders, dashboards, search and annotations, Synthetic Monitoring, the query API) and a fake
Statuspage (`statuspage/fake.ts`): a second run writes nothing,
stale groups, namespaces and dashboards go and nobody else's do, a dry run writes nothing, busy answers are retried and
refusals are not, and no token or webhook address is ever printed. `bun run infra/observability/apply-check.ts [--report
<file>]` is the stand-in for the stack and the cluster while they wait on #580 D and A: with Docker it runs `apply.ts all`
against the open-source services Grafana Cloud runs (Mimir's ruler, Alertmanager and query API, Loki's ruler, Grafana)
and a Kubernetes 1.37 API server (k3s, holding what the otel-collector module makes), all pinned images on loopback
ports. It reads back that each ruler holds exactly the loaded groups, that both evaluate every rule without an error,
that Alertmanager runs the routing, that the dashboards and the marker are there, that the API server took the
collector's four objects, that Synthetic Monitoring holds the five checks (a stand-in of its API in the check: Grafana
runs it as a service only) and k6 parses each script as uploaded, that a second run changes nothing (no rule group,
routing, Kubernetes object or check), and that `runner-alerts` answers. k3s's node cannot start the collector's pod (the Secrets Store CSI driver and AWS), so the
check stands in for `kubectl rollout status` and then runs the DaemonSet's container itself, as the API server holds it
(image, arguments, environment, user, read-only root, no capability, memory limit, mounts, service account), with
stand-in secret files and otel-lgtm's OTLP gateway in place of Grafana Cloud's: it turns ready, discovers pods through
the API server without an error, a span, a pod's log lines and its own metrics arrive with the environment's attributes
and the PII masked, and after a restart a new line arrives once and no earlier one again.

## Synthetic checks

Step 6's checks are k6 scripts in `infra/observability/synthetics/`, reviewed like code. Grafana Synthetic Monitoring
(D10) runs each every 60 s from Frankfurt, London and Mumbai, outside AWS where the platform runs (`checks.ts`):

| Check (job) | Kind | It passes when |
|---|---|---|
| `nexgile-web` | scripted | `index.html` answers 200 with the app's HTML, and the first module script it names answers 200 JavaScript (a deploy that left `index.html` pointing at assets the CDN does not have fails too) |
| `nexgile-api` | scripted | `GET /api/v1/orgs` without a session answers 401 `unauthenticated` with a request id, which only platform-api answers. The CDN routes only `/api/*`, `/mcp` and `/.well-known/*` to it, so step 6's `/healthz` cannot be asked from outside |
| `nexgile-workspace` | browser | it signs in as the synthetic person through the real sign-in page, finds the workspace `synthetic-ping` of `nexgile-synthetic`, opens its WebSocket through the gateway, handshakes and makes one round trip (`server:getStatus`: a browser cannot send a WebSocket ping), waking a stopped workspace for up to 45 s, and signs out. A 401 on the way signs in again and tries once more |

The Specs co-editing probe and the MCP `initialize` check moved to the [Specs launch page](../launch/specs.md), as
OPS-04's Specs criterion says while SPC-02 and HND-01 do not run in staging.

Two more checks read the certificates (step 4's "TLS certificate" row): Synthetic Monitoring HTTP checks, every
5 minutes from the same locations, of `https://app.<domain>/` (`nexgile-tls-app`: the web app, the API, the gateway and
the MCP endpoint share it) and `https://frames.<frames_domain>/frame.html` (`nexgile-tls-frames`). Each must be https
and must not redirect; `probe_ssl_earliest_cert_expiry` is when the served chain's first certificate expires.

- **Alerts** (`alerts/synthetics.yaml`, runbook [synthetic-check-failing.md](../runbooks/synthetic-check-failing.md)):
  `SyntheticCheckFailing` pages for 3 failed runs of one check within 5 minutes from at least 2 locations (step 3), and
  `SyntheticCheckSilent` opens a ticket when a check has had no result for 15 minutes. `nexgile_synthetic_web_up`, the
  web check's share of passed runs, is the Web app availability SLI the launch gate reads. The certificates
  ([tls-certificate.md](../runbooks/tls-certificate.md)): `TlsCertificateExpiring` opens a ticket under 21 days,
  `TlsCertificateExpiringSoon` pages under 7, and `TlsCertificateUnknown` opens a ticket when a check has read no
  certificate for an hour (ACM renews both certificates by itself, so any of them means its renewal is stuck).
- **The person.** `bun run scripts/ops/synthetic-setup.ts --env <env>`, with the environment's synthetic person in
  `NEXGILE_SYNTHETIC_USER` (step 6), makes the organisation and the workspace once and prints their ids. A workspace
  needs a repository, so it stops with exit 3 until the GitHub App is installed for the organisation (by its owner, the
  synthetic person); `NEXGILE_SYNTHETIC_REPOSITORY` (`owner/name`) names the repository when the App gives several. The
  check reads the person's email and password from Synthetic Monitoring's secret store (`nexgile-synthetic-email`,
  `nexgile-synthetic-password`), set there by hand (#580 D): they are in no file and no deploy setting.
- **Locally:** `bun run cloud:dev`; `bun run scripts/ops/synthetic-setup.ts --env local` (install the development
  GitHub App for `nexgile-synthetic` when it asks, then run it again); `bun infra/observability/synthetics/run-local.ts
  [--checks web,api,workspace] [--rounds <n> --every <seconds>]` runs the same scripts in k6's pinned image against
  `http://localhost:5180` and exits 1 when a run failed.

## Status page

The public page is Atlassian Statuspage at `status.cloud.nexgile.com` (D10; the account is #580 D), outside AWS like
the checks. The web app's Help menu links it (`NEXGILE_WEB_PUBLIC_STATUS_URL` in `infra/deploy/web-env/`), and the
launch gate reads its seven components there. Runbook: [status-page.md](../runbooks/status-page.md).

- **Components** (`infra/observability/statuspage/components.js`, the launch gate's `STATUS_COMPONENTS`, kept equal by
  a test): Web app, Sign-in, API, Agent tasks, Git integration, Specs editing, MCP endpoint, each with the alerts that
  turn it degraded: the synthetic checks' (`SyntheticCheckFailing` of its job), the fast SLO burns and the
  service-wide alerts of the same service, never an alert about one organisation or workspace. Each one's shortest
  window and `for` are at most 15 minutes (a test holds this), so the page follows what customers feel now: a slow
  burn would hold a component degraded for half an hour after a fix, or turn it degraded after a short outage ended.
  Git integration has no such alert (clone failures are measured over 30 minutes), so people alone set it.
- **The updater** (`statuspage/updater.js`, its rules in `plan.js`): Synthetic Monitoring runs it as production's
  check `nexgile-statuspage`, every 60 s from each location. Each run reads production's Alertmanager and sets a
  component "Degraded performance" while one of its alerts fires and "Operational" when none does. Silenced and
  inhibited alerts do not count; one held for business hours does. It only switches between those two statuses: a
  component a person set to partial or major outage or maintenance, and every component an open incident or
  maintenance names, is left alone. A read that fails changes nothing. `apply.ts synthetics` bundles it with
  `plan.js` and `components.js` into one script (`bundle.ts`, the same bytes from any directory) with the page's id
  and Alertmanager's address written in. Its two keys are secrets of Synthetic Monitoring's store, set there by hand
  (#580 D): `nexgile-statuspage-token` (a Statuspage API key) and `nexgile-alerts-read-token` (an access policy token
  with `alerts:read`). Its failures are not a customer check's: `StatusPageUpdaterFailing` and
  `StatusPageUpdaterSilent` open tickets.
- **Incident templates**: "Incident start", "Incident update", "Resolved" and "Planned maintenance", made from the
  texts of [comms-templates.md](../runbooks/comms-templates.md) by `statuspage/templates.ts`.
- **Checks:** `infra/observability/__tests__/statuspage.test.ts` (the components against the gate and the alert
  rules, the updater's plan, the templates, the bundle, and with Docker the bundle run in k6 against a fake
  Alertmanager and a fake Statuspage) and `apply.test.ts`. `bun run infra/observability/statuspage/updater-check.ts
  [--report <file>]` is the stand-in while the page and the stack wait on #580 D: `apply.ts statuspage` against a fake
  Statuspage, then the bundled updater every 60 s in k6 against Prometheus with the deploy's rules, Alertmanager with
  its routing and a stand-in for Synthetic Monitoring's results, through failing checks, a silence, an open incident,
  a person's status and the recovery, then watches that no slow alert moves the page after the fix (about 30
  minutes).

## Error tracking

Server-side exceptions go to the error tracker D10's ADR names (Sentry is the default) through
`beforeSend` in `apps/platform-api/src/observability/error-tracking.ts`: request headers as the desktop scrubs them
(cookie, authorization and API key headers replaced), no request body, cookies, query string or client address (the URL
keeps its path), the user as `{ id }` only, and messages, exception values, breadcrumbs and extra data through the
logger's redaction. OPS-07 step 7 adds: no query string anywhere (the `Referer` header and a breadcrumb's `url`, `from`
and `to` are cut before `?` or `#`; a breadcrumb's `query`, `http.query`, `http.fragment` and `query_string` are
dropped) and no local variables (every stack frame's `vars`, in exceptions and threads). Error events are kept 90 days
(docs/privacy/data-inventory.md). An event it cannot read is dropped, never sent as it is.

Since M2 platform-api sends them (`src/observability/error-reporter.ts`): every 500 `internal` answer of a request,
whether an unexpected exception or an `ApiError('internal')` that a handler or the route binder threw (a response that
breaks its schema, a refused redirect, an unknown action; a cause the handler wrapped goes with it), plus a WebSocket
upgrade that failed and an error that reached Bun's own handler (a 4xx, a busy database or an unavailable key is not
one), with its route, request id and the person's account id, when `SENTRY_DSN` is set (the `nexgile-platform-api` project's DSN; unset, nothing leaves). It
posts Sentry's envelope with `fetch`, without an SDK, so nothing is collected that it does not build: at most 100 events
wait, a full queue drops and logs (`error_report_failed`), a 429 or 503 pauses sending for its `Retry-After`, and a
request never waits for it. `apps/platform-api/scripts/test-error.ts` sends one test event through the same path, with
a cookie, an authorization header, a body, a query string and an email address that must not arrive; it runs in a
platform-api pod (`kubectl exec … -- bun scripts/test-error.ts`) once the Sentry account exists (#580), and its test
runs it against a fake tracker.
