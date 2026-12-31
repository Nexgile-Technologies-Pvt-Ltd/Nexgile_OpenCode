# The Cloud API

This page is for Nexgile Cloud and Specs. It says how scripts, CI jobs and other services call the Nexgile REST API with
an API token: the kinds of token and their scopes, how a call looks, errors, rate limits and where the full reference
is.

**Screens on this page:** **Account settings > API tokens** (your own tokens) and the organisation's **Settings > API
tokens** (service tokens, for owners and admins).

## Tokens

Every call is made with a token, sent as `Authorization: Bearer <token>`. A token belongs to one organisation, always
expires, and can only narrow what its role may do.

| Kind | Starts with | Acts as | Made by |
|---|---|---|---|
| **Personal** | `ngp_` | you, with your current role in the organisation | you, on **Account settings > API tokens** |
| **Service** | `ngs_` | the organisation, with its own role (Admin, Editor or Viewer) | an owner or admin, on **Settings > API tokens** |

- A personal token loses rights as soon as your role is lowered, and stops working when you leave the organisation.
- A service token keeps working when the person who made it leaves. Use it for CI and shared integrations.
- **The token is shown once,** when you make it, with **Copy**. Nobody can show it again: if you lose it, revoke it and
  make another.
- A token lasts 1 to 366 days (90 by default for a personal one). You get a notification 7 days before it expires. A
  token cannot be extended: make a new one.
- Making a token needs a sign-in within the last 15 minutes: the page asks you to sign in again if needed.

A token cannot make, list or revoke tokens, so a token that leaks cannot make more.

## Scopes

When you make a token you choose its scopes. A scope never adds a right the role lacks.

| Scope | What it reaches | For roles from |
|---|---|---|
| `org:read` | The organisation, its members and activity | Viewer |
| `members:write` | Invite, change and remove members | Admin |
| `repos:read` | The organisation's repositories | Viewer |
| `workspaces:read` | The organisation's workspaces, and its environments with their builds | Viewer |
| `workspaces:write` | Create, start and stop workspaces; add, change and build environments (Admin) | Editor |
| `audit:read` | Read and export the audit log | Admin |
| `usage:read` | Usage, the plan and storage | Admin |
| `specs:read`, `specs:write` | The Specs MCP endpoint, for a coding agent (personal tokens only) | Viewer; the spec project's role decides |

Give a token only the scopes its script needs.

## A call

The API's address is the app's address followed by `/api/v1`. An organisation's resources are under
`/api/v1/orgs/<organisation id>/…`.

```bash
curl -s -H "Authorization: Bearer $NEXGILE_TOKEN" "https://<app address>/api/v1/orgs/$ORG_ID/members?limit=50"
```

- Bodies are JSON. Unknown fields are refused, so a typo never passes silently.
- Lists come in pages: `?limit=` (1 to 100, 25 by default) and `?cursor=` with the `nextCursor` of the page before,
  which is `null` on the last page.
- Times are in UTC (`2026-11-30T17:20:00.000Z`).
- A `POST` that creates something takes an `Idempotency-Key` header: sending the same request again with the same key
  answers the first answer again instead of creating a second one.

## Errors

Every error has the same shape:

```json
{ "error": { "code": "forbidden", "message": "…", "requestId": "01a2…", "details": { "requiredScopes": ["members:write"] } } }
```

`code` stays the same; `message` is for people and may change. Quote `requestId` (also in the `X-Request-Id` header)
when you ask support about a call.

| Status | Means |
|---|---|
| 400 | The request is not valid; `details` says which fields. |
| 401 | No token, or a token that is wrong, expired or revoked. |
| 402 | A limit of the plan is reached; `details` names it. |
| 403 | The token's role or scopes do not allow it; `details.requiredScopes` names what is missing. |
| 404 | Not found, also for another organisation's resources. |
| 409 | A conflict; `details.reason` says which. |
| 429 | A rate limit; wait for `Retry-After` seconds. |
| 500, 503 | Our side; try again later. |

## Rate limits

Every answer carries `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` (in seconds). On top of each
route's own limits, a token makes at most 600 requests a minute, and all of an organisation's tokens together 3,000.

## Changes to the API

New routes and new optional fields can appear at any time: ignore fields you do not know. A change that would break a
caller gets a new route; the old one keeps working for at least 180 days after it is marked deprecated. A deprecated
route's answers carry `Deprecation`, `Sunset` and `Link` headers, and we tell the owners of tokens that still call it.

## The reference

The full list of routes, with their fields, is the API's OpenAPI document at `/api/v1/openapi.json` on the app's
address. Load it in any OpenAPI viewer, or generate a client from it.

## When something goes wrong

| What you see | What to do |
|---|---|
| 401 for a token that worked before | It expired or was revoked, or, for a personal token, you left the organisation. Make a new one. |
| 403 with `requiredScopes` | The token lacks those scopes, or its role does not allow the call. Scopes cannot be added to a token: make a new one, or ask an owner or admin. |
| 429 | Wait for `Retry-After` seconds before the next call, and spread calls out. |
| The page asks you to sign in again when you make a token | Making a token needs a sign-in within the last 15 minutes. |
| You lost the token | Nobody can show it again: revoke it and make another. |

## When a token leaks

1. Revoke it at once: **Account settings > API tokens** for your own, or **Settings > API tokens** (owners and admins)
   for a service token or any member's. The next call with it is refused.
2. Look at what it did: filter the organisation's **Audit log** by the token.
3. Make a new one with only the scopes the script needs.

If you think the leak was used against your organisation, also write to support at once ([Get help with
Cloud](./cloud-help.md)).
