# @nexgile/platform-client

**Product:** Cloud (product 2) and Specs (product 3)

The route table and typed client of `apps/platform-api`. The service validates every request and response with the
same Zod schemas the clients use, so a breaking change is a compile error instead of a production bug.

Used by `apps/web`, by the cloud runner (`@nexgile/platform-client/internal`), and later by the desktop app to sign in
to the cloud product and pull spec work items. It must stay browser-safe (see [Browser safety](#browser-safety)).

| Export | What it is |
|---|---|
| `ROUTES`, `RouteId`, `Routes` | The one route table (`src/routes.ts`), assembled from `src/schemas/<area>.ts`. Studio's part of it is `src/studio-routes.ts`: the web app loads it alone for Studio's pages. |
| `defineRoute`, `RouteDef`, `RouteScope`, `RouteIdempotency` | Declaring a route (`src/define.ts`). |
| `Id`, `Timestamp`, `Slug`, `Email`, `Locale`, `PageQuery`, `Page(item)` | Common schemas (`src/schemas/common.ts`). |
| `createPlatformClient`, `RouteInput`, `RouteOutput`, `createIdempotencyKey` | The fetch client (`src/client.ts`). |
| `PlatformApiError`, `isPlatformApiError`, `ERROR_CODES`, `codeForStatus` | Typed errors (`src/errors.ts`). |
| `paginate` | Every item of a list route, page after page (`src/pagination.ts`). |
| `workspaceRpcUrl`, `GATEWAY_CLOSE_CODES`, `gatewayCloseInfo` | The runner gateway URL and close codes (`src/gateway.ts`, PLT-08). |
| `routeRuleProblems`, `structuralRouteProblems` | The route rules (`src/route-rules.ts`). |

Subpaths: `@nexgile/platform-client/internal` (the runner's internal API schemas, PLT-15, and the runner access token
claims `RunnerTokenClaims`, PLT-09) and
`@nexgile/platform-client/schemas/<area>`.

## Using the client

```ts
import { createIdempotencyKey, createPlatformClient, paginate } from '@nexgile/platform-client'

const client = createPlatformClient({ baseUrl: '', auth: { type: 'cookie' }, clientName: 'web/1.4.0', onUnauthorized: () => goToSignIn() })

const ready = await client.call('health.ready', {})                    // typed: { status, checks }
const item = await client.call('things.create', { params: { orgId }, body: { name } }, { idempotencyKey: createIdempotencyKey() })
for await (const member of paginate(client, 'orgs.members.list', { params: { orgId } })) render(member)
```

- **Inputs are checked first.** `params`, `query` and `body` are validated with the route's schemas before anything
  is sent; a failure throws `PlatformApiError` `validation_failed` with `status: 0` and `details[].path` (`body.name`).
  Path parameters are `encodeURIComponent`-ed (`''`, `.` and `..` are refused); a query with only optional fields may
  be left out; array query fields repeat the key.
- **Cookie mode** (`{ type: 'cookie' }`, the web app): `credentials: 'include'` and `X-CSRF-Token` on `POST`, `PUT`,
  `PATCH` and `DELETE`. Set the token with `setCsrfToken` (PLT-03's `GET /api/v1/me` returns `csrfToken`). On 403
  `csrf_invalid` the client reads a fresh token from `me.get` once and retries once; a second 403 is thrown.
- **Token mode** (`{ type: 'token', token }`, tools and the desktop app): `Authorization: Bearer …` and
  `credentials: 'omit'`, never cookies. `token` may be a function, called for each attempt.
- **Timeouts:** `timeoutMs` per attempt (default 15 s; longer for a route with `answerSeconds`) gives `timeout`; a caller's `signal` rejects with its reason.
- **Retries:** a `GET` is retried at most twice on a network error, 502, 503 or 504 (200 ms, then 1 s, ±25% jitter).
  An unsafe request is retried only with an `idempotencyKey`, which is sent as `Idempotency-Key` and reused on each
  retry; such a request also waits out a 409 `idempotency_in_progress` (its `Retry-After`, at most 5 s). A change whose route
  is `repeatable` is retried without a key; when a `DELETE` finds nothing any more on such a retry, it is done.
- **`samePress`** (option, default off; the web app sets it): every request of a route that supports a key is sent with one.
  When nobody answered it (network, timeout, 502, 503, 504, a key still in progress), the same request sent again within
  three minutes has the same key. So a second press does not make a second comment, and a change that names the version it
  was made on gets its first answer, and not a 409 as if somebody else had been faster. A `DELETE` has no key: sent once
  more, it is done when nothing is there any more. Where a route takes no key, a 409 to such a second press has `isMaybeOwn`:
  the page then says that the change may be the person's own. An answered change in between ends that: the same request is a
  new one then.
- **401** calls `onUnauthorized` (the web app goes to sign-in), then throws `unauthenticated`.
- **Responses are validated** (`validateResponses`, default true): a body that does not match the route schema throws
  `invalid_response` naming the route id. `call()` serves JSON routes only. A field the schema does not have is left out
  first (`src/newer-answers.ts`): it comes from a newer platform-api, and the pages and desktop apps of before have to
  work on after a deploy. `unknownFields: 'refuse'` makes it a mismatch; the contract test uses it, so a field that no
  schema declares still fails there.
- `download(id, input)` serves the routes that stream a file (`response: { kind: 'stream' }`, such as
  `audit.export`) and resolves with the raw `Response`, its body unread
  (`const res = await client.download('audit.export', { params: { orgId }, body })`, then `res.body` or
  `res.text()`). Inputs, errors and the CSRF refresh are as for `call()`; only `GET` is retried, and the timeout
  covers the wait for the headers only, so a long download is never cut off. A JSON route does not compile there.
- `X-Nexgile-Client: <clientName>` names the client in the server's logs. The client never logs request bodies.

## Errors

`PlatformApiError` has `status` (0 when nothing was sent or no answer came), `code`, `requestId` (from the error body
or `X-Request-Id`), `details`, `retryAfterSeconds`, `routeId` and `reason` (`details.reason` of a 409). Branch on
`code`, never on `message`:

- the server's codes of `ERROR_CODES` (`validation_failed`, `unauthenticated`, `forbidden`, `not_found`,
  `conflict`, `rate_limited`, `unavailable`, …), each with its i18n key for the message people see;
- `network`, `timeout` and `invalid_response`, raised by the client itself.

A non-2xx answer whose body is not the error body (for example `/readyz`'s 503 `not_ready`) gets the code of its status
(`codeForStatus`: 503 `unavailable`, other 5xx `internal`, other 4xx `bad_request`). A page of HTML is never an answer of the
service: with a status below 500, other than 401, 413 and 429, it is `network` with the reason `answered_on_the_way`, because a filter or
a sign-in of somebody's network sent it, and its 403 says nothing about a role.

## Runner gateway

`workspaceRpcUrl(baseUrl, orgId, workspaceId)` builds the WebSocket URL of a workspace's runner gateway
(`ws(s)://<host>/api/v1/orgs/<orgId>/workspaces/<workspaceId>/rpc`, `wss://` for an `https://` base; ids that are not
UUIDs are refused). The browser connects with `WsRpcClient` and its session cookie; the route is `workspaces.rpc`.

When the gateway ends a connection it uses a code of its own range (4100 to 4199). `GATEWAY_CLOSE_CODES` maps each to
its key and what the client does next; `gatewayCloseInfo(code)` gives `{ code, key, reconnect }`, or null for any other
code (1000, 1006, `WsRpcServer`'s 4001 to 4008):

| Code | Key | `reconnect` |
|---|---|---|
| 4101 | `workspace_starting` | `backoff`: reconnect with backoff, show "Starting your workspace" |
| 4102 | `workspace_unavailable` | `later`: show the workspace state |
| 4103 | `runner_disconnected` | `now`: the runner replays the missed events |
| 4104 | `protocol_violation` | `never`: a client bug |
| 4105 | `rate_limited` | `after_retry_after`: after `retryAfterSeconds` of the final `RATE_LIMITED` envelope |
| 4106 | `session_ended` | `sign_in`: sign-in or the workspace list (after `role_changed`, reconnect) |
| 4107 | `too_slow` | `now`: replay, or `stale` and a refresh |
| 4108 | `gateway_restarting` | `now`: another instance answers |

The close reason says more (for example `role_changed` or `browser_too_slow`). The gateway itself is described in
[docs/cloud/runner-gateway.md](../../docs/cloud/runner-gateway.md).

## Route rules

Every route of `ROUTES` follows these rules (the plan conventions, "Routes and APIs"). `test/routes.test.ts` runs
`routeRuleProblems(ROUTES, ROUTE_EXEMPTIONS)` and fails naming each route that breaks one, and the platform-api binder
checks the structural part again at startup.

1. **Paths.** Public paths start with `/api/v1/`, except `/healthz`, `/readyz`, `/mcp` and the OAuth discovery
   documents `/.well-known/oauth-authorization-server` and `/.well-known/oauth-protected-resource/{mcp,api}`, which are
   `scope: 'none'`. No path starts with `/v1/`.
2. **Scope.** `scope: 'org'` (anything an organisation owns: projects, specs, work items, workspaces, exports, …) if
   and only if the path starts with `/api/v1/orgs/:orgId/` or is `/api/v1/orgs/:orgId`, so the server scopes every
   request from the path. `scope: 'user'` is the signed-in person across organisations (`/api/v1/me/…`,
   `/api/v1/auth/…`, `GET` and `POST /api/v1/orgs`, `/api/v1/invitations/…`); `scope: 'none'` has no person
   (health, webhooks, the waitlist, legal pages). A route that is not `org` and has a body or query field named
   `orgId` breaks the rule unless `test/route-exemptions.ts` lists it with a reason (for example
   `PUT /api/v1/me/current-org`, which chooses an organisation).
3. **Internal routes.** `auth: 'runner'` routes live under `/internal/v1/runner/` and have no `:orgId` or
   `:workspaceId` parameter: the workspace comes from the runner credential (PLT-15). `auth: 'operator'` routes live
   under `/internal/v1/ops/`. Other internal-listener paths (`/metrics`, `/internal/v1/jwks.json`) are listed in
   `test/route-exemptions.ts` with their reason.
4. **Idempotency.** Every `POST` answering 201 or 202 declares `idempotency`: `'supported'`, or
   `{ refuse: '<reason>' }` when its answer holds a secret. `'supported'` is only for what changes something and has a JSON
   answer, so not for a `DELETE` that answers 204: asked again it says `not_found`, and the client takes that as done. A change that names the version it was made on (`was`, `version`, `revision`) takes one, or knows by itself
   that it is done already: otherwise a second press after a lost answer hears that somebody else was faster. Such a route
   says `repeatable: true`, and the client then asks again by itself when no answer came.
5. **Ids and parameters.** Ids look like `<area>.<verb>` (`orgs.create`, `orgs.members.list`) and are the table keys;
   two routes may not share an id or a method and path; every path parameter has a schema.

## Idempotency-Key

A create endpoint a client may retry accepts `Idempotency-Key` (1 to 255 visible ASCII characters) when its route
declares `idempotency: 'supported'`. The server (`apps/platform-api/src/http/middleware/idempotency.ts`, table
`idempotency_keys`) keys it by caller (`user:<id>`, `token:<id>`, `runner:<instance id>`) and organisation of the path,
and checks a SHA-256 of the route id, path parameters, query and body:

- same key and request: the stored first answer, byte for byte, with `Idempotent-Replayed: true`;
- same key in another organisation: a separate request (one key sent to organisations A and B makes two creations);
- same key, another body or route in the same organisation: 409 `conflict`, `reason: 'idempotency_key_reused'`;
- same key still being handled: 409 `conflict`, `reason: 'idempotency_in_progress'`, `Retry-After: 1` (an attempt
  older than 60 s, a crashed instance, is taken over);
- only 2xx answers are stored, so after a 5xx the same key can be retried; keys expire after 24 hours;
- where the handler shares the route's transaction, the answer is stored in that transaction: a change that was stored although
  the service never heard so (the answer to `COMMIT` got lost) is not done again, and an attempt that is overtaken after the 60 s
  does not store its change. A handler outside it (`transaction: 'authz-only'`) cannot promise that: its key stays "being handled"
  for the 60 s, and then the request runs again;
- the replay happens after authorization: a person removed from the organisation gets 404;
- an anonymous request with the header, a malformed key, and the header on a route that does not support it
  (including `{ refuse }` routes, so no secret is ever stored) answer 400.

## Adding a route

1. Add or extend `src/schemas/<area>.ts`: `z.strictObject` schemas with a `.max()` on every string and array (use the
   common schemas), and `defineRoute({ id, method, path, params, query, body, response, status, auth, scope,
   idempotency })`. Export the area's table and spread it into `ROUTES` in `src/routes.ts`, or
   into `STUDIO_AREA_ROUTES` in `src/studio-routes.ts` for a route of Studio.
2. `bun test` here: `routes.test.ts` names any rule the route breaks. A real exception goes into
   `test/route-exemptions.ts` with its reason.
3. In `apps/platform-api`, add the handler (`authz`, `rateLimit`, `audit`, `handle`) to `src/handlers.ts`; a route
   without one fails `bun run typecheck:platform`. Organisation routes use PLT-04's `authorize()` and its isolation
   fixture.
4. Add a fixture for the route to `apps/platform-api/test/contract.integration.ts` (the client against the real
   server).

The full checklist is in [docs/cloud/platform-api.md](../../docs/cloud/platform-api.md#adding-a-route-checklist).

## Versioning

The package version is the API contract version. Removing or narrowing a field of a route schema is breaking: add a
new route id (for example `orgs.get.v2`) or make the field optional first. Adding an optional field is not breaking.
PLT-14 adds the public deprecation policy.

## Browser safety

`apps/web` bundles this package, so every file under `src/` (including `src/internal/`) imports only relative paths
inside `src/` and `zod`. `node:*`, `bun`, `fs`, `path`, `os`, `crypto`, `child_process`, `@nexgile/shared`,
`@nexgile/server-core` and `@nexgile/db` are refused; a `@nexgile/shared` subpath may be allowed in
`test/browser-safe.test.ts` only when its header says browser-safe. That test scans `src/` (static, side-effect,
dynamic and `require` imports, comments ignored), builds `src/index.ts` and `src/internal/index.ts` with
`Bun.build({ target: 'browser', minify: true })`, and holds the bundle to its budget, printing the sizes:

| Bundle (Bun 1.3.10, Zod 4.3.5; sizes at WEB-16) | Minified | Gzip | Budget |
|---|---|---|---|
| `src/index.ts` with Zod | 355 KB | 84 KB | 367 KB / 88 KB (Zod's share, 269 KB / 61 KB, plus the own-code budget) |
| Own code (`zod` external) | 93 KB | 25 KB | 96 KB / 27 KB (80 KB minified until PLT-16, 25 KB gzip until WEB-16; see the test's header) |

Tests live in `test/` with their own `test/tsconfig.json` (`types: ["bun"]`); the package's `tsconfig.json` has
`types: []`, so a test file placed under `src/` fails `bun run typecheck` (TS2307 on `bun:test`).

```bash
cd packages/platform-client && bun run typecheck && bun test
```
