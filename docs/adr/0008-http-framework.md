# 0008. HTTP framework and schemas for platform-api

- Status: Accepted
- Date: 2026-12-03
- Decision: D8
- Decided by: Aryan (owner), delegated to dev209 on 2026-12-02
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/378#issuecomment-7362878164

## Context

`apps/platform-api` serves the public API (`/api/v1/...`), the internal runner API (`/internal/v1/runner/...`), the WebSocket gateway to runners and the MCP endpoint (#367 conventions). The web app and later the desktop app call it through a typed client, `packages/platform-client`, which must stay browser-safe (PLT-13).

What the repository has on `cc05c931`: `zod` `^4.0.0` is a root dependency (`package.json:188`), resolved to 4.3.5 in `bun.lock`; `hono@4.11.4` is in `bun.lock` only as a dependency of `@modelcontextprotocol/sdk@1.29.0` (and a peer of that package's own dependency `@hono/node-server@1.19.9`); `express@5.2.1` is there for the same reason. `apps/platform-api/src/index.ts` is a scaffold (`export {}`). Bun 1.3.10 serves HTTP and WebSockets with `Bun.serve`; the headless server uses it for its health endpoint (`startHealthHttpServer`, `packages/server-core/src/bootstrap/headless-start.ts:502`), while its RPC transport runs the `ws` package on `node:http` (`packages/server-core/src/transport/server.ts:10-12`), the same server the desktop app starts in its Electron main process (plan §3.2).

PLT-01 (on `main` since `1b24f2bb`) builds the service this way: `hono` 4.11.4 and `zod` 4.3.5 are exact dependencies of `apps/platform-api/package.json`, and `apps/platform-api/src/server.ts` runs the Hono app and the WebSocket routes on `Bun.serve` (WebSocket routes do not go through Hono); one JSON error shape `{ "error": { "code", "message", "requestId", "details"? } }` with the codes in `packages/platform-client/src/errors.ts`; `defineRoute` in `packages/platform-client/src/define.ts`; every object schema is `z.strictObject`.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| Hono 4 on `Bun.serve` with Zod 4 schemas | Two direct dependencies (both MIT), one already resolved in `bun.lock` | Routing, middleware (timeouts, CORS, body limits) and `fetch`-style handlers that run on Bun; schemas shared with the client | Hono's own validator and Zod overlap; WebSocket upgrades stay outside Hono, so two code paths |
| Plain `Bun.serve` routes with Zod | No framework dependency | Fewest moving parts | We write and maintain middleware, routing and error handling ourselves |
| A Node framework (Fastify or Express) | Runs through Bun's Node compatibility layer | Large ecosystem | Node-first APIs on Bun; slower start; Express 5 is only a transitive dependency today |

## Recommendation

Runs on Bun; schemas in `packages/platform-client` shared with the web app. Name the framework and version: **Hono `4.11.4`** (MIT, the version already in `bun.lock`) on `Bun.serve`, with **Zod `4.3.5`** (MIT) as the only runtime dependency of `packages/platform-client`:

- Every route is declared once with `defineRoute` (method, path, request and response schemas) in `packages/platform-client/src/schemas/*.ts` and `routes.ts`; the server validates with the same schemas the client uses.
- WebSocket routes (the runner gateway, PLT-08; co-editing, SPC-02) use `Bun.serve`'s upgrade directly.
- Errors use PLT-01's one JSON shape; clients map codes to i18n keys.
- OpenAPI is generated from the same schemas with `z.toJSONSchema` (PLT-14).

## Decision

Accepted as recommended, approved by Aryan: Hono 4.11.4 on `Bun.serve`, Zod 4.3.5 as `packages/platform-client`'s only runtime dependency, every route declared once with `defineRoute`, OpenAPI generated from the same schemas.

## Consequences

- `apps/platform-api` adds `hono` and `zod` as direct dependencies with exact versions; `packages/platform-client` adds only `zod` and imports nothing Node-only.
- Upgrading Hono past the version `@modelcontextprotocol/sdk` resolves is a separate change with its own tests.
- Route rules (`/api/v1/orgs/:orgId/...`, `Idempotency-Key`) are PLT-13's, independent of the framework.

## Issues this unblocks

PLT-01, PLT-13, SPC-01.

## Until accepted

Runs on Bun; schemas shared with `packages/platform-client`. Build on Hono 4.11.4 and `Bun.serve` with Zod 4.3.5, keeping the framework behind PLT-01's `defineRoute` and error helpers so a change of framework does not change the schemas.

## How to revisit

Look at this again if Hono blocks a feature the gateway or MCP endpoint needs, or on a Hono major release. A different framework gets a new ADR that supersedes this one; the shared schemas and error shape stay.
