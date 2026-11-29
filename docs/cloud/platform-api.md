# platform-api

`apps/platform-api` is the control plane of the cloud products: identity, organisations, GitHub access, workspaces
and runners, the runner gateway, the specs service and the MCP endpoint. This page covers the service skeleton that
every module builds on (PLT-01): how to run it, its configuration, how routes are declared and bound, the error
model, the middleware order and the reasons behind them.

## Run it

```bash
bun install --frozen-lockfile
bun run --cwd apps/platform-api dev      # watch mode
bun run --cwd apps/platform-api start    # plain start
bun run --cwd apps/platform-api test     # unit and listener tests, no database or network
bun run typecheck:platform
```

The public listener starts on `127.0.0.1:8080`, the internal one on `127.0.0.1:8081`:

```bash
curl -i localhost:8080/healthz           # 200 {"status":"ok","version":"dev"}
curl -i localhost:8080/readyz            # 200 {"status":"ready","checks":{}}
curl localhost:8081/metrics              # Prometheus text
```

Always start the service from `apps/platform-api` (the scripts above do). Bun reads `bunfig.toml` only from the
current folder, and the repository root's `bunfig.toml` preloads the desktop app's AI fetch interceptor
(`packages/shared/src/unified-network-interceptor.ts`), which must never run in the control plane. Started from the
root (`bun apps/platform-api/src/index.ts`), the service writes a `fatal` line naming that file and exits 1 before it
opens a port.

Local overrides go in `apps/platform-api/.env.local` (ignored by git). `bun test` does not read it; tests set their
own values through `testConfig()`.

### Image

```bash
docker build -f infra/Dockerfile.api -t nexgile/platform-api:dev .
docker run --rm -p 8080:8080 nexgile/platform-api:dev
```

The image is `oven/bun:1.3.10-slim` with only the production dependencies of platform-api, runs as the base image's
`bun` user (uid 1000), listens on `0.0.0.0:8080` (public) and `127.0.0.1:8081` (internal), and has a `HEALTHCHECK`
on `/healthz`. Behind a TLS-inspecting proxy, pass the proxy as build arguments and its CA as a build secret, which
never lands in a layer: `--build-arg HTTPS_PROXY=… --secret id=extra_ca,src=<ca.pem>`.

## Configuration

Every variable is read once at startup by `src/config.ts`. Problems are collected and reported together in one
`fatal` line (`event: config_invalid`), and the process exits 1. An empty value counts as unset. Any variable that
starts with `PLATFORM_` and is not in this table stops startup naming it, so a typo never runs with a default.

| Variable | Default | Rules |
|---|---|---|
| `NEXGILE_ENV` | `development` | `development`, `test`, `staging` or `production` |
| `NEXGILE_VERSION` | `dev` | 1–100 of `A–Z a–z 0–9 . _ + -`; shown by `/healthz` and in every log line |
| `PLATFORM_ROLE` | `api,worker` | `api`, `worker` or both, comma-separated. `api` serves the route table; `worker` runs background jobs. A worker-only process still serves `/healthz`, `/readyz` and `/metrics` |
| `PLATFORM_HOST` | `127.0.0.1` | Public listener address (`0.0.0.0` in the image) |
| `PLATFORM_PORT` | `8080` | 0–65535 (0 picks a free port; the `listening` log line has the real one) |
| `PLATFORM_INTERNAL_HOST` | `127.0.0.1` | Internal listener address. Never a public address |
| `PLATFORM_INTERNAL_PORT` | `8081` | 0–65535 |
| `PLATFORM_METRICS_TOKEN` | unset | Bearer token for `/metrics`. Required in `staging` and `production`, at least 16 characters there |
| `PLATFORM_OPERATOR_TOKEN` | unset | Bearer token for operator routes. Unset: operator routes are not bound (404). At least 16 characters in `staging` and `production` |
| `PLATFORM_PUBLIC_URL` | `http://localhost:8080` | The URL people use. `http` or `https`, no user name or password; `https` in `production`. Its origin is always an allowed origin |
| `PLATFORM_ALLOWED_ORIGINS` | the public origin | Comma-separated exact origins (scheme, host, port; no path). `*` is refused; `https` only in `production`. Duplicates are dropped, host names lower-cased |
| `PLATFORM_TRUST_PROXY_HOPS` | `0` | 0–10 reverse proxies in front of the service. With 0, `X-Forwarded-For` is ignored |
| `PLATFORM_MAX_BODY_BYTES` | `1048576` | Default request body limit; a route can set its own `maxBodyBytes` |
| `PLATFORM_LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`, `fatal` |
| `PLATFORM_LOG_FORMAT` | `json` | `json` or `pretty`; `pretty` is refused in `production` |
| `PLATFORM_SHUTDOWN_GRACE_MS` | `25000` | 0–600000; how long running requests get after SIGTERM |
| `PLATFORM_REQUEST_TIMEOUT_MS` | `30000` | 1–600000; slower requests answer 503 `unavailable` (raw-body routes set their own) |
| `PLATFORM_VALIDATE_RESPONSES` | on outside `production` | `1/0`, `true/false`, `yes/no`, `on/off`. Checks every JSON answer against its route's `response` schema |
| `OTEL_SERVICE_NAME` | `nexgile-platform-api` | Service name in logs, metrics and traces |
| `NEXGILE_OTEL_ENABLED` and the `OTEL_EXPORTER_OTLP_*` variables | off | OTLP traces, as in [OpenTelemetry](../opentelemetry.md) |

Secrets can come from files: `PLATFORM_METRICS_TOKEN_FILE` and `PLATFORM_OPERATOR_TOKEN_FILE` hold a path whose
content is used as the value, with one trailing newline (`\n` or `\r\n`) removed. An empty file, an unreadable file,
or both the value and the file set stop startup; the message names the variable and never the content. The startup
line (`event: startup`) prints the configuration without secrets (`metrics_protected`, `operator_routes_enabled`).

## Routes

Routes are declared once in `@nexgile/platform-client` (`packages/platform-client/src/routes.ts`) with
`defineRoute`, so the web app and the service share the schemas:

```ts
export const thingsCreate = defineRoute({
  id: 'things.create',                 // "area.action", unique
  method: 'POST',
  path: '/api/v1/orgs/:orgId/things',  // exact; no trailing slash, case-sensitive
  params: z.strictObject({ orgId: z.uuid() }),
  body: z.strictObject({ name: z.string().min(1).max(100) }),
  response: z.strictObject({ id: z.uuid() }),
  status: 201,
  auth: 'session',                     // public | session | session_or_token | api_token | runner | operator | webhook
})
```

Every schema is a `z.strictObject` with a `max()` on every string and array, so an unknown key or an oversized value
is refused before a handler runs. `response` can also be a non-JSON kind: `{ kind: 'redirect' }`,
`{ kind: 'stream', contentTypes }`, `{ kind: 'sse' }`, `{ kind: 'html' }` (development only) or
`{ kind: 'websocket' }` (served by `registerWebSocketRoute`, not by the binder).

The service gives each route a handler (`src/handlers.ts`, one module per area):

```ts
const handler: HandlerDef<typeof thingsCreate> = {
  authz: async (ctx, input) => (await isMember(ctx.principal, input.params.orgId) ? 'allow' : 'not_found'),
  rateLimit: { key: 'user', limit: 30, windowSeconds: 60 },
  audit: 'things.create',
  handle: async (ctx, input) => ({ id: await createThing(input.params.orgId, input.body.name) }),
}
```

`bindRoutes` checks the whole table at startup and refuses to start, naming the route, when:

- a route has no handler, or a handler has no route;
- an id is not `area.action`, a path is malformed, two routes share a method and path, a path parameter has no
  `params` schema, or a `GET` route has a body;
- a `public` route has no `authz: { public: '<reason>' }`, or a non-public route has `{ public }` instead of a rule;
- a route has no `rateLimit`, or `{ exempt }` on a route whose id does not start with `health.`;
- an unsafe route (`POST`, `PUT`, `PATCH`, `DELETE`) has `audit: null` (give an action like `things.create`, or
  `{ none: '<reason>' }` for one that changes nothing);
- a `runner` or `operator` route is bound to the public listener, a public route lives under `/internal/`, a runner
  route is outside `/internal/v1/runner/`, or an operator route is outside `/internal/v1/ops/`.

Each bound route prints one `route_bound` line with its authorization, rate-limit and audit reasons, so a review of
the startup log shows every exception.

### Adding a route (checklist)

1. Schemas and `defineRoute` in `packages/platform-client/src/schemas/<area>.ts`, added to `ROUTES`.
2. A handler with `authz` (an organisation-scoped route uses PLT-04's `authorize()` once it lands), `rateLimit` and
   `audit`.
3. Error codes from `ERROR_CODES` only; a new code goes into the registry with its status and i18n key, and its
   string into `en.json` under `cloud.errors.*`.
4. Tests: the happy path, each refusal (401, 403 or 404, 400 `validation_failed`, 429), and, for an organisation
   route, PLT-04's isolation fixture (another organisation's id answers 404).
5. `bun run --cwd apps/platform-api test` and `bun run typecheck:platform`.

## Errors

Every error answer has one shape (`ApiErrorBody` in `@nexgile/platform-client`):

```json
{ "error": { "code": "validation_failed", "message": "…", "requestId": "01J…", "details": [{ "path": "body.name", "message": "…" }] } }
```

The service never sends display text for people; the web app maps `code` to the i18n key in `ERROR_CODES`.

| Code | Status | i18n key |
|---|---|---|
| `bad_request` | 400 | `cloud.errors.badRequest` |
| `validation_failed` | 400 | `cloud.errors.validationFailed` |
| `unauthenticated` | 401 | `cloud.errors.unauthenticated` |
| `quota_exceeded` | 402 | `cloud.errors.quotaExceeded` |
| `csrf_invalid` | 403 | `cloud.errors.csrfInvalid` |
| `forbidden` | 403 | `cloud.errors.forbidden` |
| `not_found` | 404 | `cloud.errors.notFound` |
| `method_not_allowed` | 405 | `cloud.errors.methodNotAllowed` |
| `conflict` | 409 | `cloud.errors.conflict` |
| `gone` | 410 | `cloud.errors.gone` |
| `payload_too_large` | 413 | `cloud.errors.payloadTooLarge` |
| `unsupported_media_type` | 415 | `cloud.errors.unsupportedMediaType` |
| `rate_limited` | 429 | `cloud.errors.rateLimited` |
| `internal` | 500 | `cloud.errors.internal` |
| `unavailable` | 503 | `cloud.errors.unavailable` |

A 500 never carries the exception message, details or a stack; the `request_failed` log line with the same
`request_id` has them. `src/http/errors.test.ts` fails when code under `src/` throws a code that is not in the
registry, and a code outside it is answered as `internal`.

## Request pipeline

Every request on both listeners passes, in this order:

1. **Request id**: a client `X-Request-Id` of 8–64 letters, digits and `-` is kept; anything else is replaced by a
   new UUIDv7. It comes back in `X-Request-Id`, in every error body and in every log line.
2. **Client IP**: the socket address, or with `PLATFORM_TRUST_PROXY_HOPS=n` the n-th address from the right of
   `X-Forwarded-For`.
3. **Observe**: a span (W3C `traceparent` accepted), a child logger with `request_id`, `trace_id`, `span_id`, the
   in-flight gauge, and at the end the metrics and one access line (`event: request`: route id, method, status,
   `duration_ms`, client IP; never the query string or a body).
4. **Security headers** on every answer: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
   `Cross-Origin-Resource-Policy: same-origin`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`
   (unless the route set its own), `Cache-Control: no-store` when the request had a `Cookie` or `Authorization`
   header or the route set none, `Strict-Transport-Security: max-age=31536000; includeSubDomains` in `production`,
   and exact-origin CORS with credentials for allowed origins other than the public one (no `Access-Control-*`
   header for any other origin).

Then, per route:

5. **Body limit**: `Content-Length` over the limit answers 413 before reading; a chunked body is counted as it
   streams and answers 413 at the first byte over the limit. A malformed `Content-Length`, or both
   `Content-Length` and `Transfer-Encoding`, answers 400.
6. **Content type**: JSON routes take only `application/json`; raw-body routes take their declared types; else 415.
7. **Origin**: an unsafe request that carries a `Cookie` must come from an allowed `Origin`, or without `Origin`
   have `Sec-Fetch-Site: same-origin`; else 403 `csrf_invalid`.
8. **Authenticate**: the session, API token or runner token (PLT-03, PLT-07); operator routes check
   `Authorization: Bearer <PLATFORM_OPERATOR_TOKEN>` in constant time (401) and need `X-Nexgile-Operator: <name>`
   (400). A principal the route does not allow answers 401.
9. **CSRF token**: cookie-session unsafe requests need a valid `X-CSRF-Token` (`CsrfVerifier`, PLT-03).
10. **Rate limit**: every rule of the route (`ip`, `user`, `org`, `token`, `runner` or `global` key; sliding window);
    the tightest decides. Answers carry `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`; a refusal is
    429 `rate_limited` with `Retry-After`, a `rate_limited` log line and `rate_limit_refusals_total{route}`.
11. **Timeout**: `PLATFORM_REQUEST_TIMEOUT_MS` (or the raw-body route's `timeoutSeconds`); a late handler's
    `ctx.signal` is aborted and the answer is 503 `unavailable` with a `request_timeout` line.
12. **Handler**: params, query and body are parsed (`{"a":` is 400 `bad_request`; schema failures are 400
    `validation_failed` with `details[].path`), `authz` runs (`deny` 403, `not_found` 404), `handle` runs, the answer
    is checked against `response` (a mismatch is 500 `internal` and a `response_invalid` line naming the route),
    redirect targets are checked (a local path or an allowed origin; anything else is 500 with `redirect_blocked`),
    and the audit hook records the action with its outcome.

Unknown paths answer 404 `not_found`; a known path with another method answers 405 `method_not_allowed` with
`Allow`. Both carry the security headers.

## Listeners

- **Public** (`PLATFORM_HOST:PLATFORM_PORT`): the route table, `/healthz`, `/readyz`, and WebSocket routes
  registered with `registerWebSocketRoute` (`src/server.ts`). A WebSocket route's `match` is checked before Hono;
  its `upgrade` runs its own Origin, session and rate-limit checks (Hono's middleware does not run for an upgrade)
  and returns a `Response` to refuse or `{ data }` to upgrade. Kinds are unique; a second route with the same kind
  throws at startup.
- **Internal** (`PLATFORM_INTERNAL_HOST:PLATFORM_INTERNAL_PORT`): `/metrics` (bearer token outside development),
  runner routes under `/internal/v1/runner/` and operator routes under `/internal/v1/ops/`. It is never exposed on a
  public address; metrics are never on the public port.

## Health and shutdown

- `/healthz` is liveness: 200 `{ status, version }` as long as the process answers.
- `/readyz` is readiness: every check registered with `registerReadinessCheck(name, fn)` (the database in PLT-02)
  runs with a 2 s limit; any failure or timeout answers 503 with the check's state (`failed` or `timeout`).
- SIGTERM or SIGINT: `/readyz` answers 503 at once (`checks.shutdown: failed`), the listeners stop accepting new
  connections, answers on open connections carry `Connection: close`, running requests get
  `PLATFORM_SHUTDOWN_GRACE_MS`, then the `onShutdown(name, fn)` hooks run (the worker, PLT-08's gateway, database
  pools), remaining sockets close with 1001, and the process exits 0. A second signal exits 1 at once.

## Logs, metrics and traces

Logs are one JSON object per line on stdout, with the OPS-04 fields first: `ts`, `level`, `service`, `env`,
`version`, `msg`, `event`, `trace_id`, `span_id`, `request_id`, `route`, `method`, `status`, `duration_ms`,
`org_id`, `workspace_id`, `user_id`. Header values go through the shared `redactSensitiveHeaders` (one list,
`SENSITIVE_HEADER_NAMES` in `packages/shared/src/utils/redaction.ts`), text through `redactSecretsInText` plus the
platform token prefixes (`nrb_`, `nrs_`, `ngp_`, `ngs_`), and fields whose names look secret are masked. Log lines
hold ids, never email addresses, names, bodies or query strings.

Metrics (Prometheus text 0.0.4 on the internal listener): `http_requests_total{route,method,status}`,
`http_request_duration_seconds{route,method}`, `http_requests_in_flight`, `rate_limit_refusals_total{route}`,
`process_resident_memory_bytes`. Labels use the route id, never the raw path, so ids in URLs never become series.

On call: the error body shows `requestId`; search the logs for that `request_id`; `/readyz` names the failed check;
`http_requests_total{status=~"5.."}` by `route` shows which endpoint fails. Suggested alerts: 5xx over 1% for
5 minutes, p95 latency over 500 ms for 10 minutes, `/readyz` failing.

## Why it is built this way

- **Deny by default.** A route that forgets its authorization, rate limit or audit setting does not start, and every
  exception carries a reason that is printed at startup.
- **One error model.** Stable codes let the web app translate errors and let tests check them; 500s never leak
  internals.
- **Origin plus token for cookies.** Cookie sessions are the only requests a browser sends on its own, so only they
  get CSRF checks; bearer tokens cannot ride a browser session.
- **Proxy headers trusted only by count.** Without a configured hop count, a client cannot choose its rate-limit key
  or its logged address.
- **Two listeners.** Metrics, runner and operator routes never share a port with the internet.
- **No fetch interceptor.** The desktop interceptor rewrites AI provider calls; the control plane must make plain
  requests, so the service refuses to start with it loaded.
