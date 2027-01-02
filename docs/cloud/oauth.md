# OAuth for MCP clients and the desktop app

platform-api is the OAuth 2.1 authorization server of the Specs MCP endpoint (HND-01) and of the desktop app's calls
to the REST API (HND-06, code in `apps/platform-api/src/modules/oauth`). A coding agent on a developer's machine
(Claude Code, Cursor, VS Code, Codex CLI, the Nexgile desktop app) finds where to sign in, registers itself, sends
the person to a consent page and gets a short-lived token for the MCP endpoint only. The person signs in once in the
browser, and each client gets its own grant, which they can revoke.

The issuer is `PLATFORM_PUBLIC_URL` (`http://localhost:5180` on the local stack, where the web app's Vite server
passes `/api`, `/mcp` and `/.well-known/oauth-*` to platform-api).

**Status.** HND-06 is in place: the discovery documents, dynamic client registration, client ID metadata documents,
the redirect URI rules, the first-party client and the tables (M1); authorize, the consent page, the token and
revocation endpoints, `verifyAccessToken` and the `oauth` route auth (M2); Connected apps, the kill switch, the
operator commands, the deletion step, the alerts and the runbook (M3). The MCP endpoint itself is HND-01's: its tools,
limits and audit record are in [docs/specs/mcp.md](../specs/mcp.md), and how to set up each coding agent is in
[docs/specs/connect-coding-agents.md](../specs/connect-coding-agents.md) (HND-04).

## Endpoints

| Method and path | What it is |
|---|---|
| `GET /.well-known/oauth-authorization-server` | Authorization server metadata (RFC 8414) |
| `GET /.well-known/oauth-protected-resource/mcp` | Protected resource metadata of the MCP endpoint (RFC 9728) |
| `GET /.well-known/oauth-protected-resource/api` | Protected resource metadata of the REST API (first-party clients) |
| `GET /.well-known/oauth-protected-resource/gateway` | Protected resource metadata of the runner gateway (the desktop app, HND-05) |
| `POST /api/v1/oauth/register` | Dynamic client registration (RFC 7591), public clients only |
| `GET /api/v1/oauth/authorize` | Authorization (RFC 6749 §4.1, PKCE S256, RFC 8707 `resource`, RFC 9207 `iss`) |
| `POST /api/v1/oauth/device_authorization` | [Sign in with a code](#sign-in-with-a-code): the program gets its codes (RFC 8628, form body) |
| `POST /api/v1/oauth/device` | The person typed the code of a program (session, CSRF; answers the request that the consent page asks about) |
| `POST /api/v1/oauth/token` | Code exchange and refresh (form body) |
| `POST /api/v1/oauth/revoke` | Revocation (RFC 7009, form body) |
| `GET /api/v1/oauth/requests/:requestId` | The consent page's view of a request (session) |
| `POST /api/v1/oauth/requests/:requestId/decision` | Allow, Allow read only or Cancel (session, CSRF) |
| `GET /api/v1/me/oauth-grants` | The person's live grants and the apps the limit signed out (session; Connected apps) |
| `DELETE /api/v1/me/oauth-grants/:grantId` | Revoke one of the person's grants (session, CSRF; 204, or 404 when it is not theirs or not live) |

The web app shows `/oauth/consent?request=<id>` (sign-in first), `/oauth/error?code=<code>` and
`/account/connected-apps`.

The discovery documents, registration, token and revocation are public, read no cookie and answer every origin with
`Access-Control-Allow-Origin: *` and no credentials (the route option `cors: 'any'`, which the route binder allows on
public routes only), so browser-based clients such as the MCP Inspector work. Their preflight allows `Content-Type`,
`Authorization` and `MCP-Protocol-Version`. The discovery documents carry `Cache-Control: public, max-age=3600`. On the local stack the
web app's Vite server answers preflights itself and allows only `localhost` origins, so run a browser-based client
on `localhost` there (the MCP Inspector does); platform-api itself answers every origin.

The authorization server metadata names the endpoints to register, authorize, get tokens and revoke them, `response_types_supported: ["code"]`,
`grant_types_supported: ["authorization_code", "refresh_token"]`, `code_challenge_methods_supported: ["S256"]`,
`token_endpoint_auth_methods_supported: ["none"]`, `client_id_metadata_document_supported: true` and
`authorization_response_iss_parameter_supported: true` (RFC 9207). While the switch `cloud.terminal_program` is on for anybody it also names
`device_authorization_endpoint` and the third grant type `urn:ietf:params:oauth:grant-type:device_code`. The MCP SDK's own schemas parse every document
(`metadata.test.ts`).

## Resources and scopes

| Resource identifier | What it protects | Who may get it |
|---|---|---|
| `<PLATFORM_PUBLIC_URL>/mcp` | the Specs MCP endpoint (HND-01) | every client |
| `<PLATFORM_PUBLIC_URL>/api` | the REST API under `/api/v1` (platform-client calls from the desktop) | first-party clients only |
| `<PLATFORM_PUBLIC_URL>/gateway` | the runner gateway's token connections (HND-05, [runner-gateway.md](runner-gateway.md)) | `nexgile-desktop-cloud` only (migration 0077) |

Identifiers are compared after removing trailing slashes; a fragment is refused. A request without `resource` gets
`/mcp` and is counted by `oauth_resource_defaulted_total`. A registered client asking for `/api` or `/gateway` gets
`invalid_target`.

Scopes, from `apps/platform-api/src/authz/scopes.ts` (`OAUTH_SCOPE_ACTIONS`):

- `specs:read`: see projects, specs and work items the person can open;
- `specs:write`: change the status of work items, link pull requests, comment and suggest edits, as the person;
- `workspaces:connect` (HND-05): open the cloud workspaces the person can use through the runner gateway. Only
  first-party clients may ask for it (`invalid_scope` for any other); it is not an API token scope. On `/api` it
  reaches only `GET /api/v1/orgs/:orgId/workspaces` (`workspaces.list`), which the desktop reads to show the
  workspaces the person can open;
- `skills:read` and `skills:write` (SAG-03): the Skills Library in the desktop app: see, publish and install skills.
  First-party clients only as well.

- `cowork:read` and `cowork:write` (DOR-3): see the workspaces and threads of the person in Cowork, and start threads, write to them and stop them, at
  `/mcp` ([Start and follow threads from another AI tool](threads-from-other-tools.md)). Every client may ask for them. They are the API token scopes
  `threads:read` and `threads:write` under another name.
- `cowork:approve` (CLI-2): say yes or no to what a thread asks to be allowed, as the person. First-party clients only: the program for the terminal
  asks for it on `/api`, together with the two above ([the cloud from the terminal](../terminal/cloud.md)). It is no API token scope.
- `company_map:read`, `data:read` and `company_map:write` (USE-8): see what counts in the company map, ask the company's systems through it, and propose entries for it, at `/mcp`
  ([Ask the company map from another AI tool](company-map-from-other-tools.md)). Every client may ask for them. They are the API token scopes of the same names. Each one is a right of its own: the page
  lets a person leave out any of them. On `/api`, where only our own programs sign in, the one for the terminal asks for `data:read` alone (USE-2), to [ask in words](../terminal/data.md).

Those three exist only while the switch `cloud.company_map` is on for anybody, and `data:read` only while `cloud.data_agent` is too, in the same way as the ones below. A person is asked for them when
an organisation of theirs has the map and lets other AI tools in. Our own programs are no other AI tools: for them it is enough that an organisation has the map. The document of `/api` names `data:read` while both
switches are on for anybody.

`cowork:*` exist only while the switch `cloud.start_outside` is on for anybody: the metadata documents of `/mcp` and of the server name them then, and so does the
401 of `/mcp` (`scope="…"`), because some clients ask for that alone. The document of `/api` names them and `cowork:approve` while
`cloud.terminal_program` is on for anybody too, so our own program knows whether to ask. A client that asks for them while the switch is off signs in without
them, and gets `invalid_scope` when it asks for nothing else. A person in no organisation with the switch is not asked for them.

A request without `scope` gets `specs:read` and `specs:write`. Organisation access is never stored in a token: every call is authorised again
by PLT-04, so a person removed from an organisation loses access on the next call.

## Clients

- **The desktop app** (`nexgile-desktop-cloud`, kind `first_party`), seeded by migration `0039_oauth.sql` with the
  redirect URIs `http://localhost/oauth/callback` and `http://127.0.0.1/oauth/callback` (CraftOAuth's) and
  `http://localhost/callback` and `http://127.0.0.1/callback` (the `oauth:start` flow's), any port, and the resources
  `/mcp`, `/api` and `/gateway` (migration 0077 added `/gateway`). If the row goes missing, platform-api puts it back at startup (`oauth_first_party_restored`).
  The Nexgile account sign-in already uses the client id `nexgile-desktop` with the account server, hence the
  other name.
- **Registered clients** (`POST /api/v1/oauth/register`): a JSON body of client metadata.
  - Public clients only: `token_endpoint_auth_method` is `none` (absent counts as `none`); anything else is
    `invalid_client_metadata`, "Only public clients are supported".
  - `grant_types` within `authorization_code` and `refresh_token`; `response_types` within `code`.
  - 1 to 10 `redirect_uris` by the rules below (`invalid_redirect_uri`).
  - `client_name` is required, 1 to 100 characters once control and format characters are removed (so a
    right-to-left override cannot reverse the name the consent page shows).
  - `client_uri` must be https. `logo_uri` is accepted and never shown, so a client cannot borrow a brand's logo.
    `scope` and unknown metadata are ignored (RFC 7591 §2).
  - The answer is 201 with `client_id` (`ngc_` and 22 characters), no secret, and `/mcp` as the only resource. A
    refusal is 400 with the OAuth error body `{ error, error_description }`.
  - Limits: 200 registrations per hour from one address (429 with `Retry-After`), and 5,000 per day from everyone
    together (429, logged `oauth_registration_flood`, OPS-04 ticket). The first 20 a day of each address do not count for
    all together, so whoever registers thousands does not keep the others out.
  - Each registration writes `oauth.client_registered` (actor `anonymous`, the caller's address in the audit row).
  - With the kill switch `specs.oauth_registration` off ([Controls](#controls)), registration answers 503
    `temporarily_unavailable` before any limit is counted (`oauth_registrations_total{result="disabled"}`, log
    `oauth_registration_disabled`).
- **Client ID metadata documents**: a `client_id` that is an `https` URL with a path (at most 200 characters) names a
  JSON document at that URL. platform-api fetches it through `safeFetch` (https only, no private, loopback,
  link-local or carrier-grade NAT address on any hop, at most 3 redirects, 5 seconds, 64 KB). The document must
  answer 200 with a JSON object whose `client_id` equals the URL, whose redirect URIs pass the rules below, and whose
  `token_endpoint_auth_method`, if present, is `none`. It is kept for the answer's `max-age`, clamped to 5 minutes to
  24 hours. The consent page names the client by the document's `client_name` (the host when it has none) and the
  URL's host. A document that cannot be fetched or is refused gives the error page, never a redirect. With the kill
  switch off, a document client not stored yet gets the error page `registration_disabled` and nothing is fetched;
  one already stored keeps working.

The daily `oauth.cleanup` job deletes registered and metadata-document clients that got no grant within 24 hours or
have had no live grant for 90 days, authorization requests and codes expired for more than a day, tokens revoked or
expired for more than 30 days, and grants revoked more than 30 days ago.

## Authorize and consent

`GET /api/v1/oauth/authorize` is a page the browser opens (public, no cookie, no CORS). It checks, in this order:

1. `client_id` (a registered client, the first-party client, or a metadata document URL) and `redirect_uri` (by the
   rules below). Any refusal here answers 302 to the web app's error page `/oauth/error?code=<code>` (`invalid_request`,
   `unknown_client`, `client_disabled`, `client_document`, `registration_disabled`, `invalid_redirect_uri`), never to
   the redirect URI, which is not trusted yet.
2. `response_type=code`; PKCE with `code_challenge_method=S256` and a 43-character `code_challenge`; `state` of at
   most 1,024 characters; the `resource` (one or more, each one this client may have); `scope`. A refusal here
   (`unsupported_response_type`, `invalid_request`, `invalid_target`, `invalid_scope`) answers 302 to the redirect URI
   with `error`, `error_description`, `state` and `iss`. Unknown parameters are ignored (RFC 6749 §3.1).

A valid request is stored for 10 minutes, belonging to no one, and answers 302 to `/oauth/consent?request=<id>`. 60
requests a minute per address. Every answer carries `Cache-Control: no-store`.

The consent page signs the person in first, then reads the request (`GET /api/v1/oauth/requests/:id`), which claims
it for that person: from then on another person, a decided request and an expired one answer 404 ("gone"). The page
shows the app's name, "Verified by Nexgile" for the first-party client and otherwise "This app registered itself",
the app's host (a metadata document's or `client_uri`'s), the host the answer goes to, a warning to allow only a
sign-in you started when every redirect URI of the app is on this computer, the person's email and what each scope
lets the app do. The buttons are Cancel, **Allow read only** (when the app asks for both scopes) and Allow, in that
Tab order.

An app that asks for `cowork:*` gets a page of its own, **Another AI tool wants to connect**: the rights in Cowork with the organisations in which they
count (`coworkIn`), those in Specs, the line "It can never approve, merge or raise a limit", and all that the other page says of the app. Its buttons are
**Allow**, **Allow read only** and **Do not allow**. When the person has it nowhere and the app asks for nothing else, only **Do not allow** is there.

The decision (`POST …/decision`, `{ allow, scopes? }`) answers `{ redirectTo }`, where the page sends the tab:

- Cancel: `error=access_denied` with `state` and `iss`; audited `oauth.consent_denied`;
- Allow: the person's grant to the app is made or extended (one live grant per person and app, the union of what
  they allowed; at most 50, the one used least recently is revoked with `grant_limit`), audited
  `oauth.grant_created` or `oauth.grant_extended`, and a code valid for 60 seconds is sent with `state` and `iss`;
- `scopes` narrows what is allowed (Allow read only sends `["specs:read"]`); a scope the app did not ask for is 422
  `scope_not_requested`.

An organisation can require its own sign-in ([single-sign-on.md](single-sign-on.md#enforcement)). Allowed in a session of
such a provider, the grant keeps the provider and the session's end (`identity_provider_id`, `identity_provider_until`)
and counts as that sign-in until then; the person signs the app in again afterwards. Allowed in another session, a grant
keeps what it had.

Nobody is ever allowed without a press of the person, the first-party client neither, also when its live grant covers
all that it asks for (RFC 8252 §8.6). Its id is no secret, and the answer goes to whoever listens at the port that was
asked for: otherwise any program on the computer, such as a command of an agent, could open the page and get an access.

## Sign in with a code

CLI-1 (#2370), behind the switch `cloud.terminal_program` ([kill-switches.md](../runbooks/kill-switches.md)): `nexgile login cloud` in a terminal
opens no page that could answer it, and often runs on a server. So it signs in with RFC 8628 (`modules/oauth/device.ts`):

1. `POST /api/v1/oauth/device_authorization` with `client_id`, `scope` and `resource` (each `resource` is a parameter of its own) answers
   `device_code` (`ngdc_…`, for the program), `user_code` (`WDJB-MJHT`, for the person), `verification_uri` (`/oauth/device`),
   `verification_uri_complete` (the same with `?code=`), `expires_in` (600) and `interval` (5). Only a first-party client may ask: another one
   gets `unauthorized_client`.
2. The person signs in at `/oauth/device` on any computer and types the code. Small letters, spaces and dashes do not matter. A code that came
   with the address only stands in the field: nothing happens before the person goes on.
3. The consent page asks, always, also when a live grant covers everything. It shows the code to compare, what the program calls itself
   (its `User-Agent`), when it began, and from which address, with a word on whether that is the place of this browser.
   The same answer given again within the ten minutes, because the page heard nothing of the first one, is told how it ended and changes nothing.
4. The program asks `POST /api/v1/oauth/token` every five seconds with `grant_type=urn:ietf:params:oauth:grant-type:device_code`, `device_code`
   and `client_id`, and hears `authorization_pending`, `slow_down` (it asked too early, and from now on waits five seconds longer),
   `access_denied`, `expired_token`, or gets its tokens, once. A second use of the code ends the tokens that the first use gave.

Everything after the code is the way of any other sign-in: the same request row, decision, grant, single sign-on, limits and audit actions. Who has the
switch in none of their organisations can type no code (403 `feature_disabled`), and an allowed one gives no tokens after the switch went off for
everybody (`unauthorized_client`). One address gets 60 codes in ten minutes; one person types 20 in ten minutes, of 25,600,000,000 that there are.

The program uses the first-party client of the desktop app, because both share the account of the computer. Connected apps therefore lists it by that name, with "Last seen as nexgile/…" beneath.

What it does not protect from: somebody who sends their own code to a person, and a person who allows it. Therefore other clients cannot use it, the
page asks each time, names the address, and says in words to allow only what one began oneself.

## Tokens

Codes, access tokens and refresh tokens are opaque: `ngac_`, `ngdc_`, `ngat_` and `ngrt_` followed by 43 base64url
characters (32 random bytes). Only their SHA-256 is stored. Logs redact these prefixes like other tokens.

`POST /api/v1/oauth/token` takes `application/x-www-form-urlencoded`, each parameter at most once, and answers
`{ access_token, token_type: "Bearer", expires_in, refresh_token, scope }` with `Cache-Control: no-store` and
`Pragma: no-cache`, or 400 with `{ error, error_description }`:

- `grant_type=authorization_code` with `code`, `client_id`, `redirect_uri` (the authorize request's), `code_verifier`
  and an optional `resource` (one of the request's; the first one asked without it). A code works once, for 60
  seconds: a second use is `invalid_grant` and ends the tokens the first use gave. Each exchange starts a token family.
- `grant_type=refresh_token` with `refresh_token`, `client_id`, an optional `resource` (one of the grant's that the
  client may have: the first-party client moves between `/mcp` and `/api` this way; the token's own without it) and an
  optional narrower `scope` (a wider one is `invalid_scope`). The refresh token rotates: the answer has a new one. A
  rotated token presented again within 10 seconds is only refused (two requests of the client racing); later it
  revokes the whole grant, audited `oauth.refresh_reuse` and `oauth.grant_revoked` (actor `system`).
  Scopes that a newer release gave, and that this one does not know, stay with the new token: this release gives nothing
  for them and does not name them, and they work again once the newer one is back.

- `grant_type=urn:ietf:params:oauth:grant-type:device_code`: [Sign in with a code](#sign-in-with-a-code).

An access token works for `OAUTH_ACCESS_TOKEN_TTL_SECONDS` (1 hour) for one resource. A refresh token stops after
`OAUTH_REFRESH_IDLE_DAYS` (30) without use, and every token of a family stops `OAUTH_REFRESH_ABSOLUTE_DAYS` (90)
after its code exchange. 300 token requests a minute per address, and 120 per client id and address; a database failure answers
503 `temporarily_unavailable` with `Retry-After: 5`.

`POST /api/v1/oauth/revoke` takes `token` and `client_id` and answers 200 whatever the token was (unknown, another
client's, already revoked; RFC 7009 §2.2), 400 `invalid_request` without `token`. An access token revokes itself, a
refresh token its whole family.

## Checking a token

`verifyAccessToken(raw, expected)` (`modules/oauth/verify.ts`, from `deps.oauth.verifier`) gives the
`OAuthPrincipal` `{ kind: 'oauth', userId, clientId, clientName, grantId, scopes, resource, expiresAt }` or null.
`expected` is `/mcp`, `/api` or the full identifier. It is one indexed lookup with the grant, the client and the
person, so a revoked grant, a client turned off and a disabled, suspended or deleted person stop a token at once.
Each answer is counted in `oauth_verify_total{outcome}` (`ok`, `malformed`, `unknown`, `not_access`, `expired`,
`revoked`, `grant_revoked`, `client_disabled`, `user_inactive`, `wrong_resource`, `error`); a database failure is
thrown, never answered as a refusal. The grant's last use is written at most once per 5 minutes.
`toMcpAuthInfo(principal, raw)` gives the MCP SDK's `AuthInfo` for HND-01.

Routes take OAuth tokens through their `auth` (`packages/platform-client/src/define.ts`):

- `auth: 'oauth'` takes only an access token for the route's resource (`/mcp` for `/mcp` and the paths under it,
  else `/api`), holding one of the route's `scopes`, which must be OAuth scopes. Without a token it answers 401
  `WWW-Authenticate: Bearer resource_metadata="<issuer>/.well-known/oauth-protected-resource/mcp"` (RFC 9728 §5.1),
  which is how an MCP client finds where to sign in;
- `auth: 'session_or_token'` also takes an access token for `/api` (first-party clients); the route's `scopes`
  list OAuth scopes besides API token scopes: `workspaces.list` and the routes of the Skills Library. Every other such
  route answers 403 `insufficient_scope`;
- a refused token answers 401 `Bearer error="invalid_token", resource_metadata="…"`, with the reason only in the log
  (`oauth_auth_failed`); a token sent with the session cookie answers 400 `ambiguous_credentials`; after 30 refused
  tokens from one address in a minute, its OAuth bearer requests answer 429.

As with API tokens, a token's rights are its person's own (PLT-04, on every call) within the actions of its scopes.

## Connected apps

`/account/connected-apps` (a tab of the account area, `apps/web/src/account/ConnectedApps.tsx`) lists the person's
live grants, the one used most recently first, at most 50 (`OAUTH_MAX_LIVE_GRANTS`): the app's name, "Verified by
Nexgile" or that it registered itself (and its host when known), what each scope lets it do, when it was connected and
last used, and the `User-Agent` it sent at its last code exchange or refresh (`last_client_info`, at most 200
characters, written only when it changed). Each person sees only their own grants (row-level security on `user_id`);
an organisation owner never sees another person's.

- **Revoke** asks first, then `DELETE /api/v1/me/oauth-grants/:grantId` revokes the grant and every token of it in one
  transaction (`oauth.grant_revoked`, reason `person`). The app's next request is refused, since tokens are checked
  against the database every time; its refresh answers `invalid_grant`. A grant revoked meanwhile answers 404 and the
  row goes.
- When a new grant went past the limit of 50, the one used least recently was revoked with `grant_limit`; a notice
  names those apps for 30 days, until the person connects them again.
- 60 lists and 30 revokes a minute per person; an OAuth token cannot call these routes (session only).

## Controls

- **Kill switch** `specs.oauth_registration` (on by default; [kill-switches.md](../runbooks/kill-switches.md#specsoauth_registration)):
  off, registration answers 503 and new metadata-document clients get the error page; the desktop app and every app
  already set up keep signing in, refreshing and passing `verifyAccessToken`, so nobody is signed out. It is checked
  in `modules/oauth/handlers.ts` rather than by the route binder, which would answer 403 `feature_disabled` instead
  of an OAuth error.
- **Switch** `cloud.terminal_program` (off by default; [kill-switches.md](../runbooks/kill-switches.md)): signing in with a code. Off for
  everybody, codes that were given before end at once; programs that are signed in stay so (Connected apps signs one out).
- **Operator commands** (`bun run admin oauth …`, each with `--reason` of at most 200 characters and `--operator`):
  `revoke-client --client <id>` revokes every live grant of the client and its tokens (`oauth.grant_revoked`, reason
  `admin`, one per grant); `--disable` also turns the client off (authorize shows `client_disabled`, its tokens are
  refused); `enable-client --client <id>` turns it on again. Each writes `oauth.client_changed` with the reason. The
  first-party client cannot be turned off (that would sign everyone out of the desktop app until a deploy); its grants
  can be revoked. The runbook says when: [oauth.md](../runbooks/oauth.md#revoke-a-clients-grants).
- **Account deletion**: OPS-07's deletion job runs the step `oauth.person` (`modules/oauth/deletion.ts`) before the
  account's rows go: it revokes the person's live grants and their tokens (`oauth.grant_revoked`, reason
  `account_deleted`, actor `system` `privacy.deletion`), then deletes their codes, tokens, requests and grants. Running
  it again finds nothing and changes nothing. A disabled or suspended person's tokens already stop at the next request.

## Audit and metrics

Audit actions (orgId null): `oauth.client_registered` (anonymous), `oauth.grant_created`, `oauth.grant_extended`,
`oauth.consent_denied` (the person), `oauth.grant_revoked`, `oauth.refresh_reuse` (system) and
`oauth.client_changed` (the operator). `oauth.grant_revoked` names its `reason`: `person` (Connected apps, actor the
person), `grant_limit` (the person over 50 grants), `refresh_reuse` (system), `admin` (an operator command) or
`account_deleted` (the deletion job). Details hold the client id and kind, the scopes and resources, never a token, a
code or a redirect URI. No organisation's audit log shows them; the runbook has the query.

Metrics: `oauth_registrations_total{result}` (`created`, `refused`, `rate_limited`, `disabled`),
`oauth_resource_defaulted_total`, `oauth_tokens_issued_total{grant_type,client_kind}`,
`oauth_refresh_reuse_total` and `oauth_verify_total{outcome}`, with no id as a label.

Alerts (`infra/observability/alerts/oauth.yaml`, with promtool tests): `OAuthRegistrationsHigh` (ticket, more than
5,000 registrations tried in a day), `OAuthRefreshReuseHigh` (ticket, more than 10 refresh token reuses in an hour)
and `OAuthVerifyErrors` (page, more than 1 percent of token checks failing on the database for 5 minutes). Runbook:
[runbooks/oauth.md](../runbooks/oauth.md).

## Tests and the benchmark

- `apps/platform-api/test/oauth.integration.ts` runs every step above against PostgreSQL, and the MCP SDK's `auth()`
  (by registration and by metadata document), the desktop's `CraftOAuth.authenticate()` and
  `prepareMcpOAuth`/`exchangeMcpOAuth` unchanged and the probe below, signing in end to end. Each item of the OAuth
  2.0 Security Best Current Practice for public clients (PKCE required, exact redirect match, no implicit grant,
  refresh rotation, `iss` in the response) has a test named after it.
- `apps/web/e2e/oauth-consent.e2e.ts` (WEB-11's suite): a registered client, the consent page (what it shows, its Tab
  order, axe), Allow and Allow read only, Connected apps and Revoke, and the error page.
- Signing in with a code: `modules/oauth/__tests__/device.integration.ts` (the server), `packages/server-core/src/cloud/__tests__/cloud-code-sign-in.test.ts`
  (the program's engine), and `apps/web/e2e/terminal-program.e2e.ts` (the real program and the pages).
- Test helpers for later issues, in `apps/platform-api/test/helpers/oauth.ts`:
  `issueTestGrant({ db, userId, clientId?, scopes, resources, resource?, now? })` writes a grant and a token pair
  directly (`{ accessToken, refreshToken, grantId }`); `approveConsentForTest({ baseUrl, authorizeUrl, email,
  person?, fetch?, decision? })` plays the browser of the consent step and returns `{ redirectTo }`.
- `cd apps/platform-api && TEST_DATABASE_URL=… bun bench/oauth-verify.ts`: `verifyAccessToken` p95 under 5 ms over
  10,000 calls and the token endpoint p95 under 50 ms (exit 1 when over).

## Redirect URI rules

Registration, metadata documents and authorize use the same rules (`redirects.ts`):

- `https://` URLs without a fragment or a user name;
- loopback `http://localhost`, `http://127.0.0.1` and `http://[::1]`, with any port. RFC 8252 §7.3 requires any port
  for the IP literals; RFC 8252 §8.3 discourages `localhost` for clients, but both desktop flows and Cursor use it,
  so it is accepted the same way. Other spellings of loopback (`http://127.1`, the long IPv6 form) and look-alikes
  (`http://localhost.evil.example`) are refused;
- a private-use scheme in reverse domain form (`com.example.app:/callback`, RFC 8252 §7.1) only when an operator lists
  it in `OAUTH_EXTRA_REDIRECT_SCHEMES` (empty by default; the MCP authorization specification asks for `localhost` or
  HTTPS);
- everything else is refused with `invalid_redirect_uri`: `http://evil.example/cb`, `javascript:`, `data:`, `file:`,
  a scheme without a dot.

At authorize the `redirect_uri` must equal a registered one exactly (path, query and a trailing slash all count),
except that a loopback URI's port is ignored on both sides.

## Settings

| Variable | Default | What it does |
|---|---|---|
| `OAUTH_ACCESS_TOKEN_TTL_SECONDS` | `3600` | How long an access token works (60 to 86400) |
| `OAUTH_REFRESH_IDLE_DAYS` | `30` | A refresh token unused this long stops working |
| `OAUTH_REFRESH_ABSOLUTE_DAYS` | `90` | A token family ends this long after its code exchange |
| `OAUTH_EXTRA_REDIRECT_SCHEMES` | empty | Private-use redirect schemes allowed besides https and loopback |

## Data

Migration `0759_oauth_device_codes.sql` adds `oauth_device_codes` (the two codes of a sign-in with a code, from where and as what the program
asked), reached only through `Db.system`; the daily `oauth.cleanup` job deletes its rows with their request.

Migration `0039_oauth.sql` adds five global tables ([database.md](database.md)): they belong to a person or to no
one, never to an organisation. `oauth_clients` is written only through `Db.system('oauth.clients')`;
`oauth_requests` and `oauth_grants` have row-level security on the person; codes and tokens are SHA-256 hashes only,
reached through `Db.system('oauth.verify')`. Every row of a person goes with their account. The data inventory lists
each column ([data-inventory.md](../privacy/data-inventory.md)).

## Testing a client against the local stack

The quickest check is the probe, which plays a new MCP client:

```bash
cd apps/platform-api && bun scripts/oauth-probe.ts --resource http://localhost:5180/mcp
```

It registers as "Nexgile OAuth probe" with a callback on `127.0.0.1`, opens the authorize address in your browser
(`--no-open` only prints it), checks the callback's `state` and `iss`, exchanges the code and prints "Signed in" with
the token response, each token masked to its prefix and length. Sign in (on the local stack, `editor@acme.test`),
read the consent page and press Allow; the app is then listed on `/account/connected-apps`, where Revoke ends it. Exit
codes: 0 signed in, 1 refused (Cancel gives `access_denied`), 2 no answer within `--timeout-seconds` (300), 64 usage.

By hand, with curl:

1. Start the stack (`bun run cloud:dev`) and open `http://localhost:5180/.well-known/oauth-authorization-server`:
   the JSON names `http://localhost:5180` as `issuer`.
2. Register a client:

   ```bash
   curl -s -X POST http://localhost:5180/api/v1/oauth/register -H 'Content-Type: application/json' \
     -d '{"client_name":"My client","redirect_uris":["http://localhost:9999/cb"],"token_endpoint_auth_method":"none"}'
   ```

   The answer holds the new `client_id`.

3. Make a PKCE pair and open the authorize URL in the browser:

   ```bash
   VERIFIER=$(openssl rand -base64 48 | tr -d '=+/' | cut -c1-64)
   CHALLENGE=$(printf %s "$VERIFIER" | openssl dgst -sha256 -binary | openssl base64 | tr '+/' '-_' | tr -d '=')
   echo "http://localhost:5180/api/v1/oauth/authorize?response_type=code&client_id=<client_id>&redirect_uri=http://localhost:9999/cb&code_challenge=$CHALLENGE&code_challenge_method=S256&state=xyz&resource=http://localhost:5180/mcp"
   ```

   Sign in, check what the consent page says and press Allow. The browser goes to `http://localhost:9999/cb?code=…`
   (nothing listens there: copy the `code` from the address bar; `state` and `iss` are next to it).
4. Exchange the code within 60 seconds:

   ```bash
   curl -s -X POST http://localhost:5180/api/v1/oauth/token \
     -d grant_type=authorization_code -d client_id=<client_id> -d code=<code> \
     -d redirect_uri=http://localhost:9999/cb -d code_verifier="$VERIFIER" -d resource=http://localhost:5180/mcp
   ```

   The answer holds an `ngat_` access token for `/mcp` and an `ngrt_` refresh token.

## Rolling back

The tables are additive (migration `0039_oauth.sql`), so rolling back the code leaves them in place and harmless:
nothing reads them, the tokens already issued are no longer accepted anywhere, and clients sign in again once the code
is back. To stop new sign-ins without a deploy, turn `specs.oauth_registration` off; to end one app's
access, use `bun run admin oauth revoke-client` ([Controls](#controls)).
