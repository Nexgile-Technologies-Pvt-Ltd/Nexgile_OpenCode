# OpenTelemetry export

Nexgile Code can send what its agents do to an OpenTelemetry collector over
OTLP/HTTP, as protobuf (default) or JSON. Export is off until a user or an
administrator turns it on.

## Turning it on

**In the app:** Settings → Enterprise → OpenTelemetry. Enter the collector's
base endpoint (for example `http://localhost:4318`; `/v1/logs`, `/v1/traces`
and `/v1/metrics` are added), pick the protocol, and add headers (one per line,
`Name: value`) and resource attributes (`key=value`) if the collector needs
them. "Send test event" checks the connection.

**For a managed machine:** set environment variables before the app starts.
When `NEXGILE_OTEL_ENABLED` is set, the environment decides and the Settings
page only shows what is in effect.

| Variable | Meaning |
|---|---|
| `NEXGILE_OTEL_ENABLED` | `1` turns export on, `0` forces it off |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Base URL of the collector |
| `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`, `..._TRACES_ENDPOINT`, `..._METRICS_ENDPOINT` | Full URL per signal (optional) |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf` (default) or `http/json` |
| `OTEL_EXPORTER_OTLP_HEADERS` | `k1=v1,k2=v2` (values may be URL-encoded) |
| `OTEL_SERVICE_NAME` | Defaults to `nexgile-code` |
| `OTEL_RESOURCE_ATTRIBUTES` | `k1=v1,k2=v2` |
| `NEXGILE_OTEL_LOG_CONTENT` | `1` also exports prompt, response and tool content |
| `NEXGILE_OTEL_EXPORT_INTERVAL_MS` | Batch interval, default 5000 |

## Privacy

By default no content leaves the machine: no prompt or response text and no
tool input or output, only names, sizes, durations, outcomes and token counts.
Content is exported only when "Include prompt and tool content" is on (or
`NEXGILE_OTEL_LOG_CONTENT=1`), and each content field is cut at 16,384
characters. Credentials in that content (values under keys such as `password`
or `api_key`, the password of an address, `Authorization` headers, keys known
by their form) are replaced with `[REDACTED]` before it is sent.

## What is exported

Every record carries `session.id`, `workspace.id`, `model` and
`llm.connection`. The resource carries `service.name`, `service.version`,
`os.type`, `os.version`, `host.arch` and any configured resource attributes.

**Events (OTLP logs)**, with `event.name` and the LogRecord event name set:

| Event | When | Attributes |
|---|---|---|
| `nexgile.session_start` | A session is created | `session.origin` (`user`, `branch`, `subsession`) |
| `nexgile.user_prompt` | A message is sent to the agent | `prompt_length`, `attachments`, `prompt.hidden`, `prompt` (content only) |
| `nexgile.tool_decision` | The user answers a permission prompt | `tool_name`, `decision` (`accept`/`reject`), `source` |
| `nexgile.tool_result` | A tool call finishes | `tool_name`, `tool_use_id`, `parent_tool_use_id`, `success`, `duration_ms`, `tool_output_length`, `tool_input` and `tool_output` (content only) |
| `nexgile.api_request` | A turn finishes | `duration_ms`, `outcome`, `tool_calls`, `response_length`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_creation_tokens`, `cost_usd`, `response` (content only) |
| `nexgile.api_error` | The model or backend reports an error | `error`, `error.code` |

**Traces:** one trace per turn. The `nexgile.turn` span covers the turn; each
tool call is a `nexgile.tool_call` child span (`tool.name`, `tool.success`); a
subagent's calls are children of the call that started the subagent. Events
carry the trace and span id of their turn or tool call.

**Metrics** (monotonic sums, delta temporality): `nexgile.session.count`,
`nexgile.turn.count`, `nexgile.token.usage` (`type` = input, output,
cacheRead, cacheCreation), `nexgile.cost.usage` (USD) and
`nexgile.tool_call.count` (`tool_name`, `success`).

## Delivery

Records are batched and sent every 5 seconds, or sooner when 256 are queued.
Failed sends are retried for HTTP 429, 502, 503, 504 and network errors, then
dropped; at most 2,048 records per signal wait in memory. On quit the app sends
what is queued (up to 3 seconds). Settings shows how much was exported and the
last error.

## In the cloud

A cloud workspace's runner (RUN-12) exports the same events and traces with the settings its owner saves in
Settings → Enterprise → OpenTelemetry (`telemetry:setOtelSettings`; members with the viewer role can read the settings
and the export status, only the owner changes them or sends a test event).

- The export leaves through the workspace's egress gateway (RUN-09), so the collector's host must be on the workspace's
  egress allow-list. Otherwise every send fails with the gateway's refusal, which **Send test event** shows; the runner
  itself is not affected.
- The `NEXGILE_OTEL_*` and `OTEL_*` variables above are not set on a runner: the saved settings are the only source.
- It is the customer's export and only theirs. The platform's own operator telemetry (the runner's health metrics and
  RPC traces, `NEXGILE_RUNNER_OTLP_*`, `apps/cloud-runner/README.md` "Telemetry") goes to the platform's collector,
  never to the customer's endpoint, and the platform's collector never receives the customer's events.
