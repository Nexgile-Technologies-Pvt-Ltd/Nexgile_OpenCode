# Sign-in and sessions

People sign in to the cloud products (the web app and platform-api) with the Nexgile account server over OpenID
Connect. platform-api is the OIDC client: it runs the Authorization Code flow with PKCE (S256), checks the ID token,
and keeps its own session for the browser in an `HttpOnly` cookie. It keeps no OIDC access or refresh token: the
server never calls the account server on the person's behalf. The code is in `apps/platform-api/src/modules/identity`
(PLT-03); the routes are declared in `packages/platform-client/src/schemas/auth.ts` and `me.ts`. The web app's pages
for it (sign-in, invitations, sessions, sign-out) are described for people in [signing-in.md](signing-in.md) (WEB-03).

A deployment can also sign people in by itself, with a code sent to their email address
([ADR 0013](../adr/0013-email-sign-in.md)): see [Sign-in by email](#sign-in-by-email). It is on by default, and a
deployment without a client at the account server offers it alone.

## The flow

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as platform-api
  participant P as Account server (OIDC)
  B->>A: GET /api/v1/auth/sign-in?returnTo=/o/acme/agents
  A->>A: state, nonce, PKCE verifier, browser binding (32 random bytes each);<br/>sign_in_attempts row with their hashes, 10 minutes
  A-->>B: 302 to P's authorize URL (code_challenge S256, state, nonce)<br/>Set-Cookie nexgile_signin=<binding>
  B->>P: authorize (the person signs in there)
  P-->>B: 302 /api/v1/auth/callback?code&state
  B->>A: GET /api/v1/auth/callback?code&state (cookie nexgile_signin)
  A->>A: attempt by state hash: unexpired, unused, binding matches; mark it used
  A->>P: token endpoint (code + PKCE verifier, client secret if any)
  P-->>A: ID token (checked: signature, issuer, audience, expiry, nonce)
  A->>A: find or create the person; refusals; new session (old cookie's session revoked)
  A-->>B: 302 returnTo, Set-Cookie nexgile_session=<token>, nexgile_signin cleared
  B->>A: GET /api/v1/me (cookie)
  A-->>B: { user, csrfToken, session }
```

What the callback checks, in order:

1. Not locked out: 30 forged or unknown callbacks from one address within 10 minutes lock that address out for the rest
   of the 10 minutes (429 `rate_limited` with `Retry-After`), even with a valid `state`. A cancelled sign-in, a provider
   that does not answer and a person who may not come in do not count: whoever shares the address goes on.
2. The attempt exists by the SHA-256 of `state`, has not expired (10 minutes) and has not been used; then its binding
   must match the `nexgile_signin` cookie (this stops login CSRF: someone else's callback URL does not sign you in as
   them). It is marked used in the same transaction, so a replayed or concurrent callback with the same `state`
   fails. A binding mismatch leaves the attempt unused.
3. An `error` from the provider (for example `access_denied`) ends the sign-in.
4. The code is exchanged with the PKCE verifier; the ID token's signature, issuer, audience, expiry and nonce are
   checked. A subject longer than 255 characters is refused.
5. The identity is looked up by `(provider, subject)`. A new identity whose email another person already has is
   refused (`account_exists`): accounts are never linked by email alone. In an installation for one organisation the
   sign-in is the company's own, and [another service of theirs](single-customer.md#another-sign-in-service) finds an account by its verified address. A disabled person is refused, and so is an
   email outside `PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS` (only a verified email counts). A new account is made only
   while its address has made fewer than 10 in the last hour (OPS-13, `ACCOUNTS_PER_IP_HOUR`; `signup_limited`
   otherwise). People whom an organisation waits for are counted apart, 2,000 an hour
   ([one network address](organisations-and-roles.md#one-network-address)).
6. A new session is created. A session cookie the browser still sent (an old session, or one planted by someone
   else) is revoked (`reauth` for the same person, `replaced` for another): a session id from before sign-in is never
   reused.

`returnTo` must be a local path of the web app: it starts with one `/` (not `//` or `/\`), has no backslash, control
or space characters, and is at most 2,048 characters. Anything else lands on `/`.

## Cookies

| Cookie | `https` public URL | `http` public URL (development) | Attributes | Lifetime |
|---|---|---|---|---|
| Session | `__Host-nexgile_session` | `nexgile_session` | `Path=/; HttpOnly; SameSite=Lax`, plus `Secure` on https; no `Domain` | until the session's absolute expiry |
| Browser binding of a sign-in in progress | `__Host-nexgile_signin` | `nexgile_signin` | the same | 10 minutes, cleared by the callback |

`SameSite=Lax`, not `Strict`, so a link from an email opens the app signed in. Requests that change something are
protected by the Origin check and the CSRF token, not by `SameSite`. The cookie holds a 32-byte random token
(base64url, 43 characters); the database keeps only its SHA-256.

A browser that is set to keep no cookies can sign nobody in, and the service can only say that the sign-in began in
another browser. So the pages for signing in and signing up write a cookie of their own (`nexgile_keeps`), read it back
and delete it at once. When it is not there, they say that the browser keeps none, before anybody tries.

## Expiry

A session ends at the first of:

- sign-out, a revoke from the session list, signing in again in the same browser, or the person being disabled;
- the idle limit: `PLATFORM_SESSION_IDLE_DAYS` (default 7) after it was last used, moved forward by use;
- the absolute limit: `PLATFORM_SESSION_MAX_DAYS` (default 30) after sign-in, however often it is used.

Every request looks the session up in the database (nothing is cached), so a revocation works on the very next
request. A use moves `last_seen_at` and the idle limit at most once every 5 minutes. A request with an unknown,
malformed, revoked or expired session cookie answers 401 `unauthenticated` with a `Set-Cookie` that clears it; one
without a cookie answers 401 without it. So does one with a session that the same browser replaced by signing in again:
that request was on its way at that moment, and clearing the cookie would end the new session too.

**What a person sees.** The page goes to the sign-in page, which says that their sign-in has ended, and after the next sign-in
they are back on the page where they were. Their other tabs go along, both ways: they sign in once. On the pages of a project,
of an organisation's home, of what is shared with a guest, of the roles, the budgets and the other settings where nobody enters a
key (`PAGES` there), what somebody typed and did not send waits for them in the tab
(`apps/web/src/shell/kept-typing.ts`): **Put it back** writes it into its field again, **Copy** copies it, and a dialog has its
words again when it is opened. The card with them can be made small when it lies over what is needed. The agent's box and a comment that was begun fill themselves. Texts shorter than 20 letters alone,
searches, passwords and codes are not kept, and a file that was chosen has to be chosen again. Only the same person sees the
words; signing out, or closing the tab, forgets them. When somebody else signs in instead, the page is loaded anew.

The same card, on the same pages, has the words of a form that closed while its person still wrote in it, because a colleague answered the
question first, ended it, or took away what it was about (`apps/web/src/shell/closed-typing.ts`). Whoever sent the form, or closed it themselves
with a button, Escape or Back, gets no card; whoever sent it a moment too late, so that the server refused it, does, also when the page hears
of the colleague before it hears the refusal, and when the words are some that the form had kept for them from before. So does whoever typed on
while it was being saved: the card says that the words from before the press are stored, and all of them stand in the form as soon as it is opened again.

Revoking a session sends a `session_revoked` notification (`{ session_id, user_id, reason }`, through `pg_notify`
when the change commits); PLT-08 listens for it and closes that session's gateway connections, and the
event streams and the open documents of the session end too. When a session runs into one of its two limits nobody
tells, so what is open is looked at every five minutes.

## CSRF rule for clients

Unsafe requests (`POST`, `PUT`, `PATCH`, `DELETE`) with the session cookie need:

1. an `Origin` header in `PLATFORM_ALLOWED_ORIGINS` (default: the origin of `PLATFORM_PUBLIC_URL`), or, without
   `Origin`, `Sec-Fetch-Site: same-origin` (PLT-01's Origin check); and
2. `X-CSRF-Token` with the `csrfToken` of `GET /api/v1/me`.

Otherwise they answer 403 `csrf_invalid`. The token is derived from the session token (HMAC-SHA-256), so it stays the
same for the life of the session and changes with every new session. `@nexgile/platform-client` in cookie mode reads it
from `me.get` and fetches it again once after a 403 `csrf_invalid`. Requests with an API token (PLT-14) need neither.

**Somebody else signs in in another tab.** All tabs of a browser have one session cookie, so a tab that still shows the pages of
the person before would act in the name of the new one. The tab that signs in says whose session it is (`nexgile-session` channel),
and the others load their page anew for that person. What the first person typed and did not send is kept for them, as when their
session ends by itself. Where that word does not arrive, the token still tells the two apart: a fresh one that belongs to somebody
else is not used, so the request stays refused (`isSamePerson` in `apps/web/src/shell/session.ts`).

## Sensitive actions: a recent sign-in

A route that needs a recent sign-in calls `requireRecentAuth(ctx, maxAgeSeconds)`
(`modules/identity/recent-auth.ts`). When the person signed in longer ago (`user_sessions.authenticated_at`, the ID
token's `auth_time`) it answers 401 `reauth_required` with `details.signInUrl`: the web app sends the person there, they
sign in again, and they come back with a new session. The address is the way they signed in to this session:

| Signed in | `details.signInUrl` |
|---|---|
| at the account server | `/api/v1/auth/sign-in?prompt=login&returnTo=<the page>` |
| by a code sent to their email address | `/sign-in?returnTo=<the page>&again=1` |
| through an organisation's own provider that is still active | `/api/v1/auth/sso/<the organisation>?prompt=login&returnTo=<the page>` |

Used by account deletion (OPS-07, 5 minutes),
organisation deletion and ownership transfer (PLT-04, 5 minutes), API token creation (PLT-14, 15 minutes) and single
sign-on settings (PLT-18, 5 minutes).

A signature on an approval asks for more ([signatures](../specs/signatures.md), SGN-11): a sign-in made after the person chose what the
signature means, and one for each signature. `maxAge=0` beside `prompt=login` sends `max_age=0`, and the session keeps how the person
signed in (`user_sessions.sign_in_method`) and when the provider says it asked them (`proved_at`). `authenticated_at` is as it was: it takes
the time of the sign-in here where a provider does not say one, and `proved_at` is empty then.

## Routes

| Route | Method and path | Notes |
|---|---|---|
| `auth.signIn` | `GET /api/v1/auth/sign-in?returnTo&prompt&loginHint` | public; 302 to the provider. `prompt` is `login` or `select_account`; `loginHint` at most 320 characters. 300 a minute per address, of which 20 may go to the Nexgile account; past that 302 to `/sign-in?error=too_many`. An email whose domain an organisation verified, with an active identity provider, goes to that provider instead ([single-sign-on.md](single-sign-on.md)) |
| `auth.callback` | `GET /api/v1/auth/callback?code&state` | public; 302 to `returnTo` or `/sign-in?error=<code>`. 300 a minute per address, 1,200 a minute in all; 30 a minute of each address have room of their own beside these, so nobody can keep the others from signing in |
| `auth.methods` | `GET /api/v1/auth/methods` | public; `{ email, account }`: whether the deployment offers the sign-in by email and the account server. 300 a minute per address |
| `auth.email.start` | `POST /api/v1/auth/email/start` | public; body `{ email, returnTo?, link? }`; sends the code, sets the binding cookie, answers `{ expiresInSeconds }`. `link` is the token of the invitation or the handed-over step the person came with. 20 a minute and 300 an hour per address, more for people an organisation waits for; 600 a minute in all, and 3 a minute of each address beside these ([Sign-in by email](#sign-in-by-email)) |
| `auth.email.verify` | `POST /api/v1/auth/email/verify` | public; body `{ code }`; sets the session cookie, answers `{ returnTo }`. 300 a minute per address, 1,200 a minute in all; 30 a minute of each address have room of their own beside these, so nobody can keep the others from signing in |
| `auth.signOut` | `POST /api/v1/auth/sign-out` | revokes the session, clears the cookie, answers `{ endSessionUrl }` (the provider's sign-out page, or null) |
| `me.get` | `GET /api/v1/me` | `{ user: { id, email, emailVerified, displayName, workArea }, csrfToken, session: { id, createdAt, expiresAt } }` |
| `me.update` | `PATCH /api/v1/me` | body `{ displayName?, workArea? }`, at least one; answers both as they are now. `workArea` is what the person mostly does (`product`, `engineering`, `operations`, `it`, or null): it decides what their home page shows first, gives no rights and is shown to nobody else. `displayName` (1 to 80 characters, trimmed, no control characters) is the person's own name, as the people of their organisations see it: someone who signed up by email has none until they give it. A name the account server gives at a later sign-in replaces it. Either way the job `identity.renamed` then writes the new name into the few texts that hold the name itself ([somebody has another name from today](../agents/another-name.md)). 30 a minute per person; audit `user.name_changed` |
| `me.broken_page` | `POST /api/v1/me/broken-page` | `{ number }`: a page of the app broke in this person's browser, and the log has a line of it under this number ([observability.md](observability.md#a-page-that-broke-in-a-browser)) |
| `me.sessions.list` | `GET /api/v1/me/sessions` | the person's active sessions: `id`, `createdAt`, `lastSeenAt`, `userAgent`, `ipPrefix` (/24 or /48, never the address), `current` |
| `me.sessions.revoke` | `DELETE /api/v1/me/sessions/:sessionId` | 204; 404 for a session that is not the person's. Revoking the current one also clears the cookie |
| `me.sessions.revokeOthers` | `POST /api/v1/me/sessions/revoke-others` | `{ revoked }`: every other active session ends |

## Sign-in by email

The deployment's own sign-in ([ADR 0013](../adr/0013-email-sign-in.md); `modules/identity/email-handlers.ts`). Signing
up and signing in are the same two requests: the first sign-in of an address makes its account, under the same
refusals as every first sign-in (`cloud.signup`, the beta allow-list, 10 new accounts an hour per caller address,
`PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS`, a disabled or suspended person).

1. `POST /api/v1/auth/email/start` with `{ email, returnTo? }`. platform-api makes a code of 8 random digits and a
   browser binding token (32 random bytes), stores the SHA-256 of both together in `email_sign_in_codes` (never the
   code), sends the email and sets the binding cookie (`__Host-nexgile_signin`, 10 minutes). The answer is
   `{ expiresInSeconds: 600 }` for every address, with or without an account.
2. The email shows the code as `1234 5678`, and its button opens `/sign-in#code=12345678`. The code sits after `#`, so
   it reaches no server and no access log; the page takes it out of the address bar.
3. `POST /api/v1/auth/email/verify` with `{ code }` and the binding cookie. A right code signs the person in: the
   session cookie is set as after the callback, an earlier session of that browser is revoked, and the answer is
   `{ returnTo }` (a path of the app, `/` for anything else).

What protects it:

- A code is good for 10 minutes, one sign-in and 5 tries, and only in the browser that asked for it. A code read from
  someone's mailbox or screen signs nobody in elsewhere, and a link cannot sign a person in to someone else's account.
- Both routes take `application/json` only and refuse an `Origin` outside `PLATFORM_ALLOWED_ORIGINS` (403
  `csrf_invalid`), so another site's page cannot call them.
- One email address gets at most 5 codes in 15 minutes and 20 a day, whoever asks: at most 100 tries a day at one
  account, each 1 in 100,000,000. One caller address may ask for 20 a minute and 300 an hour; codes for people whom an
  organisation waits for count apart, 2,000 an hour ([one network address](organisations-and-roles.md#one-network-address)).
- A wrong code locks nobody out. After 10 codes of one address whose five tries were all wrong, in 10 minutes, every code
  from it is refused with 429 for the rest of the window.
- An address on the suppression list for a bounce or a complaint ([notifications](notifications.md)) gets no email
  and the same answer. The email is sent by the request itself (10 s), not through the outbox, which belongs to an
  organisation and keeps what it sends.

The identity is `provider = 'email'` with the address (lower case) as its subject, and the address counts as verified.
It joins an existing person only when that person's primary address is verified; otherwise the sign-in is refused with
`account_exists`, so an account made at the account server with an address its maker never proved is not taken over,
and not handed to the mailbox's owner either. A sign-in at the account server with the address of an account made by
email is `account_exists` too, as for any second identity.

| Answer | When |
|---|---|
| 400 `sign_in_code_invalid`, `details.reason` `wrong` (with `attemptsLeft`) | The code does not match |
| 400 `sign_in_code_invalid`, `expired` | Older than 10 minutes, or already used |
| 400 `sign_in_code_invalid`, `attempts` | The fifth wrong try, and every try after it |
| 400 `sign_in_code_invalid`, `no_request` | No binding cookie, or none this deployment knows: the code was asked for in another browser |
| 403 `sign_in_refused`, `details.error` | One of the codes below that a first or a refused sign-in gives: `account_exists`, `user_disabled`, `account_suspended`, `domain_not_allowed`, `not_in_beta`, `signup_closed`, `signup_limited`. The web app shows it as `/sign-in?error=<code>` |
| 429 `rate_limited` with `Retry-After` | A limit above |
| 503 `unavailable` | The email could not be sent; no code is kept |
| 404 `not_found` | `PLATFORM_EMAIL_SIGNIN` is off |

Without a client at the account server, `GET /api/v1/auth/sign-in` answers 302 to `/sign-in?returnTo=…` (the page's
email form) instead of `provider_unavailable`; with `prompt` it adds `again=1`, which keeps the form for someone who is
signed in (a [recent sign-in](#sensitive-actions-a-recent-sign-in), or another account). A session made by a code
counts as signed in at that moment.

In development the `log` email provider writes each email, with its code, to `PLATFORM_EMAIL_DIR`
([notifications](notifications.md)). Audit rows are the sign-in's own (`auth.sign_in.succeeded`, `auth.sign_in.failed`
with the reasons `code_wrong`, `code_expired`, `code_attempts`, `code_no_request` and those of the table below,
`user.created`), each with `details.provider = 'email'`. `auth_email_codes_total{outcome}` counts `sent`, `suppressed`,
`send_failed`, `wrong`, `expired`, `attempts` and `no_request`; a code that signs someone in counts in
`auth_sign_in_total{outcome="succeeded"}`.

## Single sign-on: routing and enforcement

Organisations can sign their people in through their own identity provider (PLT-18, [single-sign-on.md](single-sign-on.md)):

- **Routing.** `auth.signIn` with a `loginHint` whose domain an organisation verified, with an active provider, goes to
  that provider; `GET /api/v1/auth/sso/:orgSlug` goes to an organisation's provider by name. The sign-in page's
  "Continue with work email" asks `POST /api/v1/auth/sso/discover` about the typed address (`{ method: 'sso' }` or
  `'default'`, never which organisation), says when the company's sign-in is next, and starts the sign-in with the
  address as `loginHint` either way; a failed discovery still signs in, since the server routes by the hint.
- **Enforcement.** When an organisation enforces its provider, a member at one of its verified domains whose session
  came from another provider (or who uses a personal API token) gets 403 `sso_required` on the organisation's routes,
  with `details.signInUrl` (`/api/v1/auth/sso/<slug>?returnTo=/o/<slug>/agents`). The web app's platform client tells
  the session, which shows `web.signIn.ssoRequired` like a `reauth_required` notice and then goes to that address with
  `returnTo` set to the page the person was on; the session itself is kept until the new sign-in replaces it. Owners
  are let in (the break-glass), contractors at other domains are not affected, and
  `PLATFORM_SSO_ENFORCEMENT_OFF=1` turns it off everywhere ([single-sign-on.md](single-sign-on.md#enforcement)).
- A session made through an organisation's provider records it (`identity_provider_id`) and ends at most the
  provider's `sessionMaxHours` after it starts.

## Errors on `/sign-in?error=…`

| Code | Meaning | Audit reason |
|---|---|---|
| `state_invalid` | No such sign-in, it expired (10 minutes), or it was already used (a replayed or second callback) | `state_invalid` |
| `binding_mismatch` | The callback came without the browser binding cookie of its sign-in | `binding_mismatch` |
| `token_invalid` | The code or the ID token did not verify (wrong nonce, issuer, audience, expired, unusable subject) | `token_invalid` |
| `denied` | The person declined at the provider (`access_denied`) | `provider_error` |
| `provider_error` | The provider answered another error | `provider_error` |
| `provider_unavailable` | The provider could not be reached (15 s per call), or `PLATFORM_OIDC_CLIENT_ID` is not set while the sign-in by email is off | `provider_error` |
| `account_exists` | Another person already has this email | `account_exists` |
| `user_disabled` | The person is disabled | `user_disabled` |
| `account_suspended` | An operator suspended the person (OPS-13, `bun run admin suspend --user`); no session is made and no cookie set | `account_suspended` |
| `domain_not_allowed` | The email is not a verified address of an allowed domain | `domain_not_allowed` |
| `signup_limited` | A first sign-in from an address that made 10 new accounts in the last hour, of a person no organisation waits for (OPS-13); existing accounts still sign in from it | `signup_limited` |
| `too_many` | More than 20 sign-ins at the Nexgile account begun from one address in a minute | — |
| `sso_unavailable` | `/api/v1/auth/sso/:orgSlug` for an unknown organisation or one without an active identity provider ([single-sign-on.md](single-sign-on.md)) | (none) |
| `attribute_missing` | An organisation's identity provider sent no usable email address | `attribute_missing` |
| `seats_full` | Just-in-time membership of an organisation's provider found no free seat; no session is made | `seats_full` |

A SAML response refused by its checks ([single-sign-on.md](single-sign-on.md#what-the-service-checks)) shows
`token_invalid`, `state_invalid`, `attribute_missing` or `provider_error`, and is audited with the check that refused
it: `signature_invalid`, `audience_mismatch`, `expired`, `replayed`, `not_in_response_to`, `attribute_missing` or
`provider_error`.

Every outcome writes an audit row with `org_id = null`: `auth.sign_in.succeeded`, `auth.sign_in.failed` (with the
reason, never a token or code), `user.created`, `auth.sign_out` and `auth.session.revoked` (by whom, which session).
Metrics: `auth_sign_in_total{outcome}`, `auth_sessions_active` (sampled every minute), `auth_callback_duration_seconds`
(the callback's own time, without the provider's).
Log events: `auth_sign_in` (outcome, provider, user id), `auth_callback_failed` (the reason and outcome codes only) and
`session_revoked` (session id, reason); no log line carries a cookie value, CSRF token, `code`, `state`, PKCE
verifier, ID token or email address. To find why sign-ins fail, look at `auth_sign_in_total{outcome}` and at the
`auth.sign_in.failed` audit rows grouped by `details.reason`.

## Configuration

| Variable | Default | Rules |
|---|---|---|
| `PLATFORM_OIDC_ISSUER` | `https://accounts.nexgile.com` | The account server. In `staging` and `production` it must be `https` and not on this machine |
| `PLATFORM_OIDC_CLIENT_ID` | unset | The web app's client at the account server. Required in `staging` and `production` only while `PLATFORM_EMAIL_SIGNIN` is off; unset, the deployment signs people in by email alone |
| `PLATFORM_EMAIL_SIGNIN` | `true` | The [sign-in by email](#sign-in-by-email). `false` turns its two routes off (404) and leaves the account server as the only sign-in |
| `PLATFORM_OIDC_CLIENT_SECRET` (or `_FILE`) | unset | The client secret, sent with HTTP Basic (`client_secret_basic`); unset for a public client |
| `PLATFORM_SESSION_IDLE_DAYS` | `7` | 1–365, at most `PLATFORM_SESSION_MAX_DAYS` |
| `PLATFORM_SESSION_MAX_DAYS` | `30` | 1–365 |
| `PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS` | unset (every domain) | Comma-separated domains; only verified emails of these domains may sign in |

## What the account server must provide

To be confirmed with its owner (decision D4):

- an OIDC client for the web app per environment, with the redirect URI `<PLATFORM_PUBLIC_URL>/api/v1/auth/callback`;
- the Authorization Code flow with PKCE S256, and the scopes `openid profile email` (no `offline_access`);
- the `email` and `email_verified` claims, and `auth_time` in the ID token (for `requireRecentAuth`; no signature is possible without it);
- `prompt=login` (sign in again), `max_age` (signatures send `max_age=0`) and, optionally, `login_hint`;
- HTTPS discovery (`<issuer>/.well-known/openid-configuration`) and, optionally, a client secret and an
  `end_session_endpoint`.

Staging and production each use their own client. Until the account server has registered the staging client,
staging sign-in stays closed and development and review happen on the local stack.

## The development identity

`apps/platform-api/scripts/dev-oidc.ts` is a local OpenID Connect provider with no password, for development and
tests (it never runs in `staging` or `production`: the script refuses to start there, and platform-api refuses a
plain-HTTP or loopback issuer there):

```sh
bun apps/platform-api/scripts/dev-oidc.ts            # --port 9400 --users infra/dev/seed/users.json --host 127.0.0.1
# PLATFORM_OIDC_ISSUER=http://127.0.0.1:9400
# PLATFORM_OIDC_CLIENT_ID=nexgile-web-dev
# PLATFORM_OIDC_CLIENT_SECRET=dev-only
```

Copy the three lines into `apps/platform-api/.env.local` (Bun reads that file only when the command runs in
`apps/platform-api`; `bun run cloud:dev` runs this script as its `dev-oidc` service and sets them itself). Without
them, platform-api tries the real account server and sign-in fails.

Its sign-in page lists the people of `infra/dev/seed/users.json` (`owner@acme.test`, `admin@acme.test`,
`editor@acme.test`, `member@acme.test`, `viewer@acme.test` and the `@globex.test` people; when the file does not
exist, one person `dev@acme.test`) as buttons, with an email field for someone new. `loginHint=<email>` signs that
person in without the page, listed or not. Every person gets the subject `dev|<email>` and a verified email.
`--users` takes a JSON array of `{ "email": string, "name": string }`; a relative path resolves against the folder the
command runs in. `--host 0.0.0.0` and `--issuer <url>` serve it from a container.

Tests sign people in the same way with `signIn(baseUrl, email)` of `apps/platform-api/test/helpers/sign-in.ts`, which
drives the flow through a fake OIDC server the test starts.

## Signed-in requests from a terminal

Every manual check of the cloud issues uses this. `BASE` is `http://localhost:8080` when platform-api runs alone
(with `dev-oidc.ts` running and its lines in `.env.local`), and `http://localhost:5180` in the local stack, whose web
app proxies `/api`. `jq` is optional; the `bun -e` line does the same.

```sh
BASE=http://localhost:8080; JAR=/tmp/nexgile-owner.jar
curl -s -c $JAR -b $JAR -L "$BASE/api/v1/auth/sign-in?loginHint=owner@acme.test&returnTo=/api/v1/me"   # prints the /api/v1/me JSON
CSRF=$(curl -s -b $JAR $BASE/api/v1/me | bun -e 'console.log(JSON.parse(await Bun.stdin.text()).csrfToken)')
curl -s -b $JAR -X POST -H "Origin: $BASE" -H "X-CSRF-Token: $CSRF" $BASE/api/v1/me/sessions/revoke-others
```

`-L` follows the redirects to the development identity and back. A second person uses a second jar and another
`loginHint`. Unsafe requests need both the `Origin` header and `X-CSRF-Token`; JSON bodies also need
`-H 'Content-Type: application/json'`. To sign out:

```sh
curl -s -b $JAR -X POST -H "Origin: $BASE" -H "X-CSRF-Token: $CSRF" $BASE/api/v1/auth/sign-out   # {"endSessionUrl":null}
curl -s -o /dev/null -w '%{http_code}\n' -b $JAR $BASE/api/v1/me                                 # 401
```

## Disabling a person

`disableUser(deps, userId, reason)` (`modules/identity/disable.ts`, used by OPS-13 and OPS-07) sets
`users.disabled_at` and revokes every open session (`user_disabled`) in one transaction, with one `session_revoked`
notification each. The person's next request answers 401 and a new sign-in ends at `user_disabled`.

## Suspending a person

An operator's `bun run admin suspend --user <email>` (OPS-13, [abuse.md](../runbooks/abuse.md)) sets
`users.suspended_at`, `suspended_reason` and `suspended_by` and revokes every open session (`user_suspended`, actor the
operator) in one transaction with the `admin.suspended` audit event, with one `session_revoked` notification each, so
the person's gateway connections close too. The next request answers 401, and a new sign-in ends at
`/sign-in?error=account_suspended`. `unsuspend` clears the columns; the person signs in again as before.

## Data kept

`users` (primary email cut to 320 characters, display name cut to 200; while suspended, OPS-13's `suspended_at`,
`suspended_reason` (500 characters) and `suspended_by`, the operator's email address, kept with the audit event as a
security record), `user_identities` (provider, subject, email, and `issued_by`: the settings of an organisation's provider under which it gave the number), `user_sessions` (token and CSRF hashes, times, `created_ip`, `user_agent` cut to 512), `sign_in_attempts` and `email_sign_in_codes` (the address a code went to, the hashes of its binding token and of the code, `return_to`, times, wrong tries, `created_ip`).
The daily `identity.cleanup` job deletes sign-in attempts and codes after a day and sessions revoked or expired more
than 30 days ago (OPS-07 may change both). Account deletion and export are OPS-07's.
