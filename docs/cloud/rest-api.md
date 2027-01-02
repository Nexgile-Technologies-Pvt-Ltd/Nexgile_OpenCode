# REST API conventions

Every endpoint of platform-api follows these rules (PLT-14). External callers get a stable contract from them: scripts,
CI jobs and integrations with an [API token](api-tokens.md). The route table is `ROUTES` in `packages/platform-client`
(PLT-13), and the binder in `apps/platform-api/src/http/bind-routes.ts` enforces most of what follows.

## Shape

- **Paths.** The base path is `/api/v1`. An organisation's resources live under `/api/v1/orgs/:orgId/…`; a route
  about the caller lives under `/api/v1/me/…`.
- **Bodies.** JSON only, with `Content-Type: application/json` (a few named routes stream CSV or take raw uploads).
  Field names are camelCase.
- **Values:**
  - ids are UUIDv7 strings;
  - timestamps are RFC 3339 in UTC (`2026-11-30T17:20:00.000Z`);
  - a day is `YYYY-MM-DD`;
  - money is an integer of minor units with its currency code (`{ "amount": 2000, "currency": "USD" }`).
- **Unknown fields** in a body or query are refused (400 `validation_failed`), so a typo never passes silently. Only
  the public routes, which links in mails open, take a query field that they do not know.
- **Text** is Unicode. Half of a character, as a program leaves it that cuts a text to a length, is stored as `U+FFFD`;
  a NUL character is refused (400, or 422 where a route checks its own texts). A text in which nothing can be seen, such
  as a zero-width space alone, counts as an empty one, so it cannot be a name.

## Lists

Lists page with a cursor:
- **Query:** `?limit=1..100` (default 25) and `?cursor=<the nextCursor of the page before>`.
- **Answer:** `{ items: [...], nextCursor: string | null }`; `nextCursor` is null on the last page.
- **Cursors** are opaque and stay valid for at least 24 hours. A cursor this service did not make answers 400
  `validation_failed` (`query.cursor`).

## Errors

Every error has the same body (PLT-01):

```json
{ "error": { "code": "forbidden", "message": "…", "requestId": "01a2…", "details": { "requiredScopes": ["members:write"] } } }
```

`code` is stable; `message` is for people and may change; `requestId` is also in the `X-Request-Id` header.

One exception: a link of the web app that a person pressed, such as **Download**, gets a page with the same status and
headers, words and a way back. A browser tells it by `Sec-Fetch-Mode: navigate` and `Sec-Fetch-Dest: document`; no other
request gets it.

| Status | Codes |
| --- | --- |
| 400 | `bad_request`, `validation_failed` (`details`: the paths and messages), `confirm_mismatch` |
| 401 | `unauthenticated`, `reauth_required` (`details.signInUrl`) |
| 402 | `quota_exceeded` (`details: { limitKey, limit, used, resetsAt }`, [usage-and-quotas.md](usage-and-quotas.md)) |
| 403 | `forbidden`, `csrf_invalid`, `feature_disabled`, `not_in_beta`, `legal_not_accepted`, `sso_required`, `account_suspended`, `org_suspended`, `workspace_suspended`, `needs_person` (an agent asked for a change that only a person makes) |
| 404 | `not_found`, also for another organisation's resources: whether something exists is not shown |
| 405, 409, 410, 412, 413, 415 | `method_not_allowed`, `conflict` (`details.reason`), `gone`, `precondition_failed`, `payload_too_large`, `unsupported_media_type` |
| 409, 422 | more than a hundred codes of single parts, such as `key_taken`, `phase_approved`, `not_org_member` and `limit_reached`: 409 when the state of the resource is in the way, 422 when a value is |
| 429 | `rate_limited` (`Retry-After` and `details.retryAfterSeconds`), and `suggestions_paused` and `rescan_too_soon` of their routes |
| 500, 503 | `internal`, `unavailable`, `mcp_disabled`, `capacity_full` |

`ERROR_CODES` in `packages/platform-client/src/errors.ts` lists every code with its status. A client that does not know
a code goes by the status.

## Authentication

Routes take a session cookie (`auth: 'session'`), or a session cookie or `Authorization: Bearer <token>`
(`auth: 'session_or_token'`, the routes in [api-tokens.md](api-tokens.md#scopes)):
- **Session-only routes:** a bearer token on one answers 401 with `details.reason` `session_only`, whatever the token.
- **Both credentials:** a cookie and a bearer token together answer 400 (`ambiguous_credentials`).
- **CSRF:** a bearer request without a cookie needs no CSRF token and no `Origin`: it carries no ambient credential,
  and it gets no CORS headers unless its origin is allowed. With any cookie the `Origin` check applies first (403
  `csrf_invalid`).
- **No credential:** the two routes of a feedback sender (`POST /api/v1/feedback/:key` and its files,
  [feedback.md](../specs/feedback.md#from-your-own-application)) are for pages of other sites. They read no cookie and no token,
  and answer CORS only to the addresses their sender allows, whatever `CORS_ALLOWED_ORIGINS` says. The address for alarms (`POST
  /api/v1/feedback/alarms/:secret`, [feedback.md](../specs/feedback.md#alarms-from-production)) is for monitoring tools: the secret in it
  is all it reads, and it answers no other site.

A bad token answers 401 with `WWW-Authenticate: Bearer error="invalid_token"`, the same body whatever the reason. A
missing scope answers 403 with `WWW-Authenticate: Bearer error="insufficient_scope"` and `details.requiredScopes`.

```bash
curl -s -H "Authorization: Bearer $TOKEN" "https://<host>/api/v1/orgs/$ORG/members?limit=50"
```

## Rate limits

Answers carry `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` (seconds); a refusal is 429 with
`Retry-After`. Each route sets its own limit, per person, per organisation or per address.
Of an IPv6 address the first 64 bits count.

API tokens have their own limits on top:
- 600 requests a minute per token;
- 3000 a minute across an organisation's tokens;
- after 30 failed bearer authentications from one address in a minute, its bearer requests answer 429.

## Idempotency

A `POST` that creates (201 or 202) takes `Idempotency-Key: <1 to 255 visible characters>` (PLT-13). So do other changes, and
the OpenAPI file says which: `x-idempotency: supported`. Among them are most of those that name the version they were made on
(`version`, `expectedVersion`): without a key such a change, sent again after its answer got lost, is refused with 409
`version_conflict`, as if somebody else had been faster. So do deletions that answer something: without a key the second
request hears 404. The same key
with the same body answers the first answer again, with `Idempotent-Replayed: true`. The same key with another body
answers 409 (`idempotency_key_reused`). The same key while the first request still runs answers 409
(`idempotency_in_progress`).

After a 5xx, or when no answer came, send the request again with the same key. Where the change was stored although you
did not hear so, you get its first answer and nothing is done twice. A few routes also ask other systems (GitHub, a
ticket system, a runner). There a request whose answer got lost inside the service answers 409
(`idempotency_in_progress`) for a minute, and after that it runs again: look first whether the thing is there.

A route with `x-repeatable: true` in the OpenAPI file needs no key for that: the same request again, at once and from the same
caller, changes nothing more and gets the same answer. A `DELETE` of this kind answers 404 (`not_found`) the second time, which
then means that the first one was done.

Keys belong to the caller: a person (`user:<id>`) or a token (`token:<id>`), never shared between them. They are kept
24 hours.

A route whose answer holds a secret refuses the header with 400:
- token creation (the token);
- a host that threads may call, and its new secret (the secret);
- invitation create and resend (the invitation link).

**Failure mode:** a stored answer lost with a database restore means a retried request runs again.

## Words that two people change

The name or the text of one thing in Specs or Studio (a project, a spec, a folder, a theme, a place, the answer to a
question out of a meeting) is changed field by field. The body of these routes takes an optional `was`: the fields that
are changed, as the person saw them (`{ "name": "Payment", "was": { "name": "Pay" } }`). When somebody else wrote
something else there meanwhile, nothing changes and the answer is 409 `conflict` with
`details: { "reason": "changed_meanwhile", "now": { "name": "Paying" } }`, which has the fields that are different as they
are now. Show what stands there, and send the change again with `now` as the new `was`. The same words twice are no
conflict.

A list of people, files, repositories or addresses that two people change at the same moment is not refused: with `was`,
what both put in or took out holds.

Fields that the change leaves out stay as they are, so send only what changes. Without `was` the new words replace the old
ones. The web app always sends it, keeps what was typed, and says what somebody else wrote.

For whoever adds a route: `packages/platform-client/test/specs-same-words.test.ts` reads every `PATCH` and `PUT` of Specs.
One that takes words or a list and has nothing that says what the person saw makes it red, until the route has its `was`
or stands in the test with the reason why it needs none.

## Settings that two people change

Settings and lists are sent as a whole, so the second of two people who have the same page open would take out what the
first one just saved. The body of these routes therefore takes `expected`: the settings the change was made from, as the
API last answered them. When they are different now, nothing changes and the answer is 409 `conflict` with
`details: { "reason": "settings_changed", "current": … }`. Put both changes together, and send them with `current` as the
new `expected`. That is what the web app does: it saves a list or a simple form again by itself, and shows a longer form
(the approval rules, who can read a source, the groups of single sign-on) with both changes in it before it saves.

Without `expected` the new settings always replace the old ones. A `PATCH` compares only the fields it changes.

**In Specs and Studio**, what people write has a `version` that comes back with a change, or the change says what the
person saw of the fields they change ([words that two people change](#words-that-two-people-change)).

Settings that a **program** keeps have routes of their own, `/api/v1/orgs/:orgId/config/<kind>`: one shape for every kind of setting, with an `ETag` for
each and `If-Match` for each change, and `POST …/config/check`, which says what a whole set of settings would change
([settings through the API](settings-api.md)). For files of Terraform and OpenTofu there is a provider on top of them
([settings as code](settings-as-code.md)).

## Versioning and deprecation

- **Additive changes** may ship at any time: new routes, new optional fields, new values a client must tolerate. The web
  app and the desktop app leave a field they do not know out (`packages/platform-client/src/newer-answers.ts`), so a page
  that is open during a deploy works on. A new value in a list of values (a new source of feedback, a new trigger) is
  something that a page from before cannot read: that answer fails there with `invalid_response`, and the web app then
  says **The app was updated** with **Reload** (`apps/web/src/shell/newer-app.ts`); its other pages work on. When the
  answer to a change cannot be read, the change was made all the same: the page says that it was done, and not that it
  went wrong (`wasDoneUnread` in `apps/web/src/shell/errors.ts`).
- **A field of an answer goes in two steps.** A page from before needs it: without it, it cannot read the whole answer.
  So the schema makes it optional and the platform sends it on, with a value that is safe for a page that still reads
  it. Once every release that needs it is out of use, it goes. In the same way a question may ask for a new field, and
  needs it only one release later. `bun scripts/deploy/open-pages.ts --base-ref <release>` finds what was forgotten,
  and runs before each deploy.
- **A breaking change** gets a new route id and path (PLT-13); the old route keeps working until its sunset.
- **A route on its way out** declares `deprecated: { since, sunset, link }`. Every answer of it carries:
  - `Deprecation: @<unix seconds>` (RFC 9745, a Structured Field Date);
  - `Sunset: <HTTP date>` (RFC 8594), never before the deprecation;
  - `Link: <docs>; rel="deprecation"`.
- **Notice period:** a route that takes tokens is deprecated at least 180 days before its sunset; the binder refuses
  less.
- **Who still calls it:** each call adds to `api_deprecated_calls_total{route}` and logs `api_deprecated_call`
  with the calling token's id (`actor_id`), so its owners can be told.

## OpenAPI

`GET /api/v1/openapi.json` (public, `Cache-Control: public, max-age=300`) is the OpenAPI 3.1.0 document of every
route that takes API tokens. It is generated from `ROUTES` (`apps/platform-api/src/http/openapi.ts`):
- request schemas are `z.toJSONSchema(…, { io: 'input' })` and responses `io: 'output'`;
- security is the `bearerAuth` scheme, with each route's scopes in `x-required-scopes`;
- the error body is the `Error` component;
- the settings (`…/config/<kind>`) have paths, a value and scopes of their own for each kind, made from the list of kinds
  (`apps/platform-api/src/modules/settings-api/openapi.ts`). `writeOnly` marks the fields that are never read;
- each route has a sentence that says what it does: `apps/platform-api/src/http/route-words.ts`, and for Studio
  `apps/platform-api/src/studio/programs/words.ts`. A test refuses a route without one;
- each route of Studio also has an example of its body and its answer, made from its schemas (`examples.ts` beside it) or written by hand in `words.ts`. A
  test reads each example with the schemas of its route.

What somebody else gets of it is written so that generators make a program from it that works and goes on with a later version
(`packages/agent-spec/src/api-file`): [a program made from the description of the API](../agents/programs-from-the-api.md) has the lines for each
language and says what a gateway takes. These settings stand behind the address:

| Setting | What it does |
| --- | --- |
| `area=studio` | The routes of Studio alone: [Studio for programs](../agents/studio-for-programs.md) |
| `groups=threads,studio.pipeline` | Only these groups. A group is a tag in the file, and the first part of the name of a route; those of `studio`, `specs` and `settings` have two parts, and the first one alone means all of them. A name that is not there answers 400 with the list of all |
| `version=3.0` | `3.1` (when it is missing), `3.0` or `2.0` |
| `words=open` | Where an answer has one of some words, a later version can have another one |

The whole document is made and packed once for each version, for whoever asks first. Some groups of it are only put together.

`apps/platform-api/test/__snapshots__/openapi.json` holds it, so every contract change shows in a pull request's
diff. Regenerate it with:

```bash
cd apps/platform-api && bun scripts/openapi.ts
```
