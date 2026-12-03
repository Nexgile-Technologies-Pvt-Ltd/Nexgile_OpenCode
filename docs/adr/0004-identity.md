# 0004. Identity through an OIDC IdentityProvider

- Status: Accepted
- Date: 2026-12-03
- Decision: D4
- Decided by: Aryan (owner), delegated to dev209 on 2026-12-02
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/378#issuecomment-7362878164

## Context

People sign in to the web app for Cloud and Specs, and the desktop app later signs in to the same account (HND-03). The desktop app already signs in to the Nexgile account server for licensing only (`docs/nexgile-account.md`): OpenID Connect with PKCE (S256) and a loopback redirect, issuer `NEXGILE_ACCOUNT_ISSUER` (default `https://accounts.nexgile.com`), public client `NEXGILE_ACCOUNT_CLIENT_ID` (`nexgile-desktop`), a licence with plan and seats, and the organisation from the `org_id` and `org_name` claims. The client side is `packages/server-core/src/account/oidc.ts` and `account-service.ts`; it uses `jose` 6.1.3 (`bun.lock`).

The account server itself is not in this repository. On 2026-11-28 and again on 2026-11-29 (`curl` of `https://accounts.nexgile.com/.well-known/openid-configuration`, CONNECT 502 through the proxy) it could not be reached from the environments used to write the plan and this ADR, so what it supports beyond the desktop sign-in is unverified.

PLT-03 proposes `IdentityProvider { id; beginSignIn; completeSignIn; endSessionUrl? }` with one implementation, `OidcIdentityProvider`, reusing `oidc.ts` with no new package, configured by `PLATFORM_OIDC_ISSUER`, `PLATFORM_OIDC_CLIENT_ID` and `PLATFORM_OIDC_CLIENT_SECRET`, and a development OIDC server (`apps/platform-api/scripts/dev-oidc.ts`, port 9400). Organisations, members, invitations and roles of the cloud live in platform-api (PLT-04), not in the sign-in provider.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| Extend the Nexgile account server (OIDC) | Work by the account server's owner: a web client per environment, redirect URIs, claims | One Nexgile account for licence, desktop and cloud; no password storage in platform-api | Depends on a server outside this repository whose capabilities are unverified |
| Build sign-in into `platform-api` (email link or password, plus social sign-in) | Password or link flows, recovery, MFA, abuse protection, all ours | No outside dependency | A second Nexgile account beside the licence account; security-critical code to own |
| A hosted identity provider (OIDC) | Monthly fees per active user; a subprocessor (OPS-14); account migration later | Mature sign-in, MFA and enterprise SSO quickly | Lock-in; the licence account and the cloud account differ unless the account server federates to it |

## Recommendation

An OIDC client behind an `IdentityProvider` interface (PLT-03), pointed at the Nexgile account server. Organisations and members stay in platform-api (PLT-04), so the account server only has to sign people in. Before staging opens sign-in, the account server's owner confirms these capabilities on #378 or on PLT-03:

| Capability | Needed for | What to confirm | If missing |
|---|---|---|---|
| Web redirect URIs | Web sign-in (PLT-03, WEB-03) | A confidential or public client per environment with redirect URI `<PLATFORM_PUBLIC_URL>/api/v1/auth/callback`, PKCE S256, HTTPS discovery | Sign-in stays closed on that environment (PLT-03) |
| Token lifetimes | Sessions and recent sign-in checks (PLT-03) | ID token lifetime, `auth_time` claim, refresh token lifetime, `prompt=login` support | PLT-03 shortens its own session limits |
| Organisations | Mapping the licence organisation to a cloud organisation | Whether `org_id` and `org_name` are stable and can be used to suggest the cloud organisation | Cloud organisations are created in platform-api only (PLT-04) |
| Members | Showing who belongs to a licence organisation | Whether the server lists the members of an organisation, and to whom | Members are managed in platform-api only (PLT-04) |
| Invitations | Inviting a person who has no account yet | A sign-up page that returns to the invitation link (WEB-03 `NEXGILE_WEB_PUBLIC_ACCOUNT_SIGNUP_URL`) | The invitation email links to the account server's own registration first |
| Verified email | Matching invitations to people | `email` and `email_verified` claims | Invitations need a code instead of email matching |

Who confirms: the account server's owner, whom Aryan names, answering in a comment on #378; the answers go into this ADR's Decision section when it is accepted.

## Decision

Accepted as recommended: an OIDC client behind `IdentityProvider` (PLT-03), pointed at the Nexgile account server, with organisations and members in platform-api (PLT-04). The account server's owner is Aryan, who confirms the capability table from the server's settings. Until a row is confirmed, PLT-03 builds that row's "If missing" column.

## Consequences

- PLT-03 builds one provider, the account server over OIDC; development uses the fake OIDC server, and no development sign-in can be turned on in staging.
- The desktop app keeps its own licence sign-in (`nexgile-desktop`); cloud calls from the desktop use platform-api's OAuth server (HND-06).
- Organisation single sign-on (PLT-18) adds providers behind the same interface later.

## Issues this unblocks

PLT-03, WEB-03, HND-03.

## Until accepted

OIDC client behind an `IdentityProvider` interface. The Nexgile account server is the only provider; record the answers to the capability table above as they arrive.

## How to revisit

Look at this again when the account server's owner has answered the table, or if the account server cannot give a web client before the first staging sign-in. Moving to a hosted provider or built-in sign-in gets a new ADR that supersedes this one.
