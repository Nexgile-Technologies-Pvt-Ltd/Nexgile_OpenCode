# Nexgile account (optional, licensing only)

Nexgile Code can be signed in to a Nexgile account under **Settings → Account**. Signing in is
optional. It is used only to check the license. Nothing in the app requires it, and it never
changes how models are reached: agents keep using your own providers (API keys or provider
sign-ins under **Settings → AI**).

## Nexgile account and Nexgile Cloud

**Settings → Account** has two sections that sign in to different things:

- **Nexgile account** (this page): the license. It never reaches your team's data.
- **Nexgile Cloud**: where your team's specs and work items live. Signing in there adds the `nexgile-specs` source
  to the workspace and the **Work items** view, so you can run the items assigned to you on this computer and their
  status reaches the team. It has its own sign-in, its own tokens and its own sign-out; signing out of one leaves
  the other as it is. See [desktop/nexgile-cloud.md](desktop/nexgile-cloud.md).

## Signing in

1. Open **Settings → Account** and click **Sign in with Nexgile**.
2. Your browser opens the account server's sign-in page. Sign in there (the account server
   decides which methods it offers, for example email, Google, GitHub or your organization's
   identity provider).
3. The browser returns to the app, and the page shows the account, the organization and the
   license (plan, status, end date and seats).

**Cancel** stops a sign-in that is still waiting for the browser. A sign-in that is not finished
within 10 minutes stops by itself.

## How it works

- OpenID Connect Authorization Code flow with PKCE (S256), for a native app: the system browser
  opens the account server's authorize page and redirects back to a loopback address on this
  computer (`http://localhost:<port>/callback`). No hosted relay is involved.
  Every page in the browser can open that address, so only the answer with this sign-in's own `state`
  ends the wait. Any other gets a page that says so, and the app goes on waiting.
- The ID token is checked against the account server's published keys (signature, issuer,
  audience, expiry and the sign-in's nonce) before the app uses anything in it.
- The access and refresh tokens are stored in the app's encrypted credential store. The account
  details and the last license check are kept in `~/.nexgile-opencode/account.json` (no tokens), so the
  page can show them without a network connection.
- The license is checked when the app starts, every 12 hours, and when you click **Check
  license**. An expired access token is renewed with the refresh token. If the account server
  cannot be reached, the saved license stays and the page says when it was last checked. If the
  account server no longer accepts the sign-in, the page asks you to sign in again.
- **Sign out** revokes the tokens at the account server (when it can be reached) and deletes
  them, and the saved account details, from this computer.

The signed-in account is also recorded in two enterprise features:

- **Audit export** (Settings → Enterprise): the export header names the account (`account.id`
  and `account.email`).
- **OpenTelemetry export**: events carry `enduser.id` (the account id) and
  `nexgile.license.plan` / `nexgile.license.status`. The email address is never exported.

## Account server

The app signs in with `https://accounts.nexgile.com` by default. Organizations that run their own
account server, and testers, can point the app at another OpenID Connect provider:

| Variable | Default | Meaning |
|---|---|---|
| `NEXGILE_ACCOUNT_ISSUER` | `https://accounts.nexgile.com` | Issuer URL. The app reads `<issuer>/.well-known/openid-configuration`. |
| `NEXGILE_ACCOUNT_CLIENT_ID` | `nexgile-desktop` | Public client id registered at the account server (no client secret). |

The account server must use HTTPS (plain HTTP is accepted only for `localhost` and
`127.0.0.1`), allow loopback redirect URIs on any port for the client (RFC 8252), support PKCE
with S256, and issue refresh tokens for the `offline_access` scope.

A sign-in belongs to the account server it was made with: after changing
`NEXGILE_ACCOUNT_ISSUER` the app shows "Not signed in" until you sign in with the new server.

### License

The app reads the license from, in order:

1. The endpoint named `nexgile_license_endpoint` in the discovery document, called with the
   access token (`Authorization: Bearer …`). It returns JSON such as:

   ```json
   { "status": "active", "plan": "Pro", "expires_at": "2027-01-01T00:00:00Z", "seats": 5, "features": ["agents"] }
   ```

2. Otherwise, a `nexgile_license` claim with the same fields in the ID token.

`status` is one of `active`, `trial`, `expired` or `none`. A license whose `expires_at` has
passed shows as expired. Without either source the page shows "No license".

The organization comes from the `org_id` and `org_name` claims (or a `nexgile_org` object with
`id` and `name`).

## The cloud products

The web app and platform-api (the cloud products) sign people in with the same account server, as a separate
OpenID Connect client: platform-api runs the Authorization Code flow with PKCE (S256) and a server-side session
cookie, keeps no account server tokens, and needs its own client registered for each environment (redirect URI
`<PLATFORM_PUBLIC_URL>/api/v1/auth/callback`). The desktop app's client and sign-in are unchanged. See
[cloud/sign-in.md](cloud/sign-in.md) for the flow, what the account server must provide and the development
identity used locally and in tests.

