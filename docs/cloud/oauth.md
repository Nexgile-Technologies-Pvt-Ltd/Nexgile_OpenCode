# OAuth for MCP clients and the desktop app

platform-api is the OAuth 2.1 authorization server of the Specs MCP endpoint (HND-01) and of the desktop app's calls
to the REST API (HND-06, code in `apps/platform-api/src/modules/oauth`). A coding agent on a developer's machine
(Claude Code, Cursor, VS Code, Codex CLI, the Nexgile desktop app) finds where to sign in, registers itself, sends
the person to a consent page and gets a short-lived token for the MCP endpoint only. The person signs in once in the
browser, and each client gets its own grant, which they can revoke.

The issuer is `PLATFORM_PUBLIC_URL` (`http://localhost:5180` on the local stack, where the web app's Vite server
passes `/api`, `/mcp` and `/.well-known/oauth-*` to platform-api).

**Status.** HND-06 lands in three steps. In place now: the discovery documents, dynamic client registration, client
ID metadata documents, the redirect URI rules, the first-party client and the tables. Authorize, the consent page,
the token and revocation endpoints and `verifyAccessToken` come with M2; Connected apps, the kill switch and the
deletion step with M3.

## Endpoints

| Method and path | What it is |
|---|---|
| `GET /.well-known/oauth-authorization-server` | Authorization server metadata (RFC 8414) |
| `GET /.well-known/oauth-protected-resource/mcp` | Protected resource metadata of the MCP endpoint (RFC 9728) |
| `GET /.well-known/oauth-protected-resource/api` | Protected resource metadata of the REST API (first-party clients) |
| `POST /api/v1/oauth/register` | Dynamic client registration (RFC 7591), public clients only |
| `GET /api/v1/oauth/authorize` | Authorization (M2) |
| `POST /api/v1/oauth/token` | Code exchange and refresh (M2) |
| `POST /api/v1/oauth/revoke` | Revocation (RFC 7009, M2) |

These routes are public, read no cookie and answer every origin with `Access-Control-Allow-Origin: *` and no
credentials (the route option `cors: 'any'`, which the route binder allows on public routes only), so browser-based
clients such as the MCP Inspector work. Their preflight allows `Content-Type`, `Authorization` and
`MCP-Protocol-Version`. The discovery documents carry `Cache-Control: public, max-age=3600`. On the local stack the
web app's Vite server answers preflights itself and allows only `localhost` origins, so run a browser-based client
on `localhost` there (the MCP Inspector does); platform-api itself answers every origin.

The authorization server metadata names the four endpoints above, `response_types_supported: ["code"]`,
`grant_types_supported: ["authorization_code", "refresh_token"]`, `code_challenge_methods_supported: ["S256"]`,
`token_endpoint_auth_methods_supported: ["none"]`, `client_id_metadata_document_supported: true` and
`authorization_response_iss_parameter_supported: true` (RFC 9207). The MCP SDK's own schemas parse every document
(`metadata.test.ts`).

## Resources and scopes

| Resource identifier | What it protects | Who may get it |
|---|---|---|
| `<PLATFORM_PUBLIC_URL>/mcp` | the Specs MCP endpoint (HND-01) | every client |
| `<PLATFORM_PUBLIC_URL>/api` | the REST API under `/api/v1` (platform-client calls from the desktop) | first-party clients only |

Identifiers are compared after removing trailing slashes; a fragment is refused. A request without `resource` gets
`/mcp` and is counted by `oauth_resource_defaulted_total`. A registered client asking for `/api` gets
`invalid_target`.

Scopes, from `apps/platform-api/src/authz/scopes.ts` (`OAUTH_SCOPE_ACTIONS`):

- `specs:read`: see projects, specs and work items the person can open;
- `specs:write`: change the status of work items, link pull requests, comment and suggest edits, as the person.

A request without `scope` gets both. Organisation access is never stored in a token: every call is authorised again
by PLT-04, so a person removed from an organisation loses access on the next call.

## Clients

- **The desktop app** (`nexgile-desktop-cloud`, kind `first_party`), seeded by migration `0039_oauth.sql` with the
  redirect URIs `http://localhost/oauth/callback` and `http://127.0.0.1/oauth/callback` (CraftOAuth's) and
  `http://localhost/callback` and `http://127.0.0.1/callback` (the `oauth:start` flow's), any port, and the resources
  `/mcp` and `/api`. If the row goes missing, platform-api puts it back at startup (`oauth_first_party_restored`).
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
  - Limits: 10 registrations per hour from one address (429 with `Retry-After`), and 1,000 per day from everyone
    together (429, logged `oauth_registration_flood`, OPS-04 ticket).
  - Each registration writes `oauth.client_registered` (actor `anonymous`, the caller's address in the audit row).
- **Client ID metadata documents**: a `client_id` that is an `https` URL with a path (at most 200 characters) names a
  JSON document at that URL. platform-api fetches it through `safeFetch` (https only, no private, loopback,
  link-local or carrier-grade NAT address on any hop, at most 3 redirects, 5 seconds, 64 KB). The document must
  answer 200 with a JSON object whose `client_id` equals the URL, whose redirect URIs pass the rules below, and whose
  `token_endpoint_auth_method`, if present, is `none`. It is kept for the answer's `max-age`, clamped to 5 minutes to
  24 hours. The consent page names the client by the document's `client_name` (the host when it has none) and the
  URL's host. A document that cannot be fetched or is refused gives the error page, never a redirect.

The daily `oauth.cleanup` job deletes registered and metadata-document clients that got no grant within 24 hours or
have had no live grant for 90 days, authorization requests and codes expired for more than a day, tokens revoked or
expired for more than 30 days, and grants revoked more than 30 days ago.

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

Migration `0039_oauth.sql` adds five global tables ([database.md](database.md)): they belong to a person or to no
one, never to an organisation. `oauth_clients` is written only through `Db.system('oauth.clients')`;
`oauth_requests` and `oauth_grants` have row-level security on the person; codes and tokens are SHA-256 hashes only,
reached through `Db.system('oauth.verify')`. Every row of a person goes with their account. The data inventory lists
each column ([data-inventory.md](../privacy/data-inventory.md)).

## Testing a client against the local stack

1. Start the stack (`bun run cloud:dev`) and open `http://localhost:5180/.well-known/oauth-authorization-server`:
   the JSON names `http://localhost:5180` as `issuer`.
2. Register a client:

   ```bash
   curl -s -X POST http://localhost:5180/api/v1/oauth/register -H 'Content-Type: application/json' \
     -d '{"client_name":"My client","redirect_uris":["http://localhost:9999/cb"],"token_endpoint_auth_method":"none"}'
   ```

   The answer holds the new `client_id`.
