# API tokens

Scripts, CI jobs and integrations call the platform with API tokens instead of a browser session (PLT-14). A token
belongs to one organisation and can only narrow what a person or role may do. The code is
`apps/platform-api/src/modules/api-tokens/`, the scopes are `src/authz/scopes.ts`, and the table is migration
`0023_api_tokens.sql`.

## Kinds

| Kind | Prefix | Acts as | Role |
| --- | --- | --- | --- |
| Personal | `ngp_` | its owner, in one organisation | the owner's current role, read on every request |
| Service | `ngs_` | the organisation, made by an owner or admin | its own `service_role`: `admin`, `editor` or `viewer` |

A personal token loses rights as soon as its owner is demoted. A service token keeps working when its creator leaves,
with its own role. Creating a workspace with such a token answers 409 `token_creator_left`, because the creator would
own it.

## Format and storage

```text
ngp_<43 base64url characters: 32 random bytes><6-character checksum>     53 characters, ^ng[ps]_[A-Za-z0-9_-]{49}$
```

The checksum is the first 6 base64url characters of the SHA-256 of the prefix and the body. The server checks it
before any database query, so a typo or garbage costs nothing.

The database keeps:
- only `token_hash`, the SHA-256 of the whole token;
- `display_prefix`, the first 8 characters, for lists.

The secret is shown once, when the token is created. Logs redact `ngp_…` and `ngs_…` values and every field whose name
says token, key, secret, password, credential, auth or cookie.

## Scopes

A token's rights are the intersection of its role and its scopes. A scope never adds a right the role lacks: an
editor's `members:write` token gets 403 on the members routes.

Each route names the scopes that reach it (`scopes` in `packages/platform-client`), and its action must also be in one
of the token's scopes.

| Scope | Routes | Lowest role it is for |
| --- | --- | --- |
| `org:read` | `GET /api/v1/orgs` (only the token's organisation), `GET …/orgs/:orgId`, `…/members`, `…/activity` | viewer |
| `members:write` | `POST …/invitations`, `PATCH` and `DELETE …/members/:userId` | admin |
| `repos:read` | `GET …/repositories` | viewer |
| `workspaces:read` | `GET …/workspaces` | viewer |
| `workspaces:write` | `POST …/workspaces`, `…/workspaces/:workspaceId/start`, `…/stop` | editor |
| `audit:read` | `GET …/audit-events`, `POST …/audit-events/export` | admin |
| `usage:read` | `GET …/usage/summary`, `…/usage/daily`, `…/usage/export`, `…/plan`, `…/storage/usage` | admin |

The lowest role, `minRole` in `API_TOKEN_SCOPES`, is what WEB-15 and WEB-18 show. Later issues add their scopes in
their own pull requests: `specs:read` and `specs:write` (HND-06), `specs:approve`, `specs:restore`, `feedback:write`,
`skills:read` and `skills:write`.

Every other route is session-only and answers 401 to a bearer token. That includes:
- sign-out and sessions;
- organisation create, update, delete and transfer;
- invitation accept;
- secrets, billing and the workspace gateway;
- object downloads;
- token management.

## Calling with a token

```bash
curl -s -H "Authorization: Bearer $TOKEN" https://<host>/api/v1/orgs/$ORG
```

| Situation | Answer |
| --- | --- |
| Unknown, expired, revoked, malformed or wrong checksum | 401 `unauthenticated` with `WWW-Authenticate: Bearer error="invalid_token"`; the body is the same in every case. The reason goes only to the log line `api_token_auth_failed` (with `actor_id`, the token's id, when it is known) and to `api_token_auth_failures_total{reason}` |
| A known token that is expired or revoked | as above, plus the audit row `auth.api_token_rejected` (at most one per token an hour) |
| The token's organisation is not the path's | 404, as for a non-member |
| The route needs a scope the token lacks | 403 `forbidden`, `details: { requiredScopes }`, `WWW-Authenticate: Bearer error="insufficient_scope", scope="…"` |
| A session cookie and a bearer token together | 400 `bad_request`, `details: { reason: 'ambiguous_credentials' }` |
| A bearer token on a session-only route | 401 |

A bearer request skips the CSRF token check but not the `Origin` check. It also gets no CORS headers unless its origin
is allowed. A change made with a token is audited with `actor_type = 'api_token'` and `actor_id` the token's id.
`Idempotency-Key` answers are kept per token (`token:<id>`, PLT-13).

## Limits

- **Per token:** 600 requests a minute.
- **Per organisation:** 3000 a minute across all its tokens; sessions are not counted.
- **Per address:** after 30 failed bearer authentications in a minute, every bearer request from it answers 429,
  even with a valid token.
- **Refusals:** 429 `rate_limited` with `Retry-After` and the `RateLimit-*` headers.
- **Last use:** `last_used_at` and `last_used_ip` are written at most once every 5 minutes per token.

Measured on PostgreSQL 16 in Docker: 1,000 requests of `GET /api/v1/orgs/:orgId` by bearer token and by cookie each
had p95 within about 1 ms of each other, both about 5 ms (`test/api-tokens.integration.ts`).

## Operations

- **Metrics:**
  - `api_token_auth_failures_total{reason}`;
  - `api_token_requests_total{kind}`.
- **Suggested alerts (OPS-04):**
  - `api_token_auth_failures_total{reason="unknown"}` above 300 in 5 minutes: page. Someone is guessing tokens, or
    trying a leaked list.
  - `auth.api_token_rejected` for one token more than 10 times in an hour: ticket to the organisation's owners. A
    revoked token is still in use.
- **"My script gets 401":** look at the token's row (`expires_at`, `revoked_reason`) and at the
  `api_token_auth_failed` lines with its id.
