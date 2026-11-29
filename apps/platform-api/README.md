# @nexgile/platform-api

**Product:** Cloud (product 2) and Specs (product 3)

Control plane, specs service, runner gateway and MCP endpoint.

- identity, organisations, members and roles;
- GitHub App installation and short-lived repository tokens;
- workspace and runner lifecycle, and a WebSocket gateway that forwards the RPC channels to a workspace runner;
- the specs module: documents, live co-editing, comments, suggestions, versions, approvals, work items and audit;
- an HTTP MCP endpoint so coding agents (desktop, cloud and others) can read specs and pick up work items.

Its schema and migrations live in `packages/db`.

## Status

The service skeleton (PLT-01) is in place: configuration, the two listeners, the route binder with its startup
refusals, the middleware chain (request id, client IP, security headers, body limit, content type, Origin and CSRF
checks, authentication, rate limits, timeout), the error model, health and readiness, JSON logs, Prometheus
metrics, optional OTLP traces, WebSocket route registration, graceful shutdown, and the image
(`infra/Dockerfile.api`). Sign-in and sessions (PLT-03, `src/modules/identity`) are in place: the OIDC client of the
Nexgile account server, the session cookie, CSRF tokens, the session list and `requireRecentAuth`
([docs/cloud/sign-in.md](../../docs/cloud/sign-in.md)). The other modules (organisations, GitHub, workspaces,
runners, specs, MCP) are added by the issues that own them.

Read [docs/cloud/platform-api.md](../../docs/cloud/platform-api.md) for configuration, route conventions, error
codes and the middleware order.

```bash
bun run --cwd apps/platform-api dev     # public 127.0.0.1:8080, internal 127.0.0.1:8081
bun run --cwd apps/platform-api test
bun run typecheck:platform
```

Start it from this folder (the scripts above do): started from the repository root, the root `bunfig.toml` would
preload the desktop app's AI fetch interceptor, and the service refuses to run with it.

## Layout

- `src/index.ts`: entry; refuses to run with the fetch interceptor, then `main()`.
- `src/main.ts`: roles, listeners, signals and the shutdown sequence.
- `src/config.ts`: every environment variable, checked at startup.
- `src/server.ts`: the two `Bun.serve` listeners and `registerWebSocketRoute`.
- `src/http/`: the apps, `bindRoutes`, the error model, the request context and `middleware/`.
- `src/observability/`: logger, metrics, tracing.
- `src/modules/<area>/`: handlers by area (`health`, `identity`); `src/handlers.ts` joins them.
- `scripts/dev-oidc.ts`: the development identity (a local OIDC provider with the seeded people, no password).
- `src/lifecycle.ts` (`onShutdown`), `src/audit.ts`, `src/jobs/worker.ts`.
- `test/`: listener and process tests, `test/helpers/test-app.ts` for building the apps with fake dependencies, and
  `test/helpers/sign-in.ts` (`signIn(baseUrl, email)`) for tests that need signed-in people.
