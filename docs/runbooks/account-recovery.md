---
owner: PLT-03
last_reviewed: 2026-12-03
alerts: []
---
# A person cannot sign in

Status: Draft (OPS-09, #407), from PLT-03's [sign-in.md](../cloud/sign-in.md) and PLT-18's
[single-sign-on.md](../cloud/single-sign-on.md). Started by people: a support request from someone who cannot sign in
to the web app. The steps depend on decision D4 (where sign-in lives); both paths are below until it is decided. For
many failed sign-ins at once, see [sso.md](sso.md) (an organisation's provider) or
[api-availability.md](api-availability.md) (the service).

Nexgile never holds a password. People sign in at an identity provider over OpenID Connect: the Nexgile account
server, or their organisation's own provider when it uses single sign-on. platform-api only checks what the provider
says and keeps its own session. So support cannot reset a password or a second factor; it finds out which side
refuses, fixes what is ours, and sends the person to the provider for the rest.

## Before you act on an account

Verify the requester first, every time (the support playbook, "Verifying a requester"): the request comes from the
account's own email address, or an owner of the person's organisation confirms it from inside the web app. Never
change, unsuspend or reveal anything about an account on the word of someone else, and never say whether an address
has an account to someone who is not verified. A request that looks like someone trying to take over an account is
[security-incident.md](security-incident.md).

## Find which side refuses

1. Ask for the address of the page they end on. A refusal by platform-api ends on `/sign-in?error=<code>`; a refusal
   at the provider stays on the provider's page.
2. Look the person up, and read their recent sign-ins (the database, as on-call; the address is the one they sign in
   with):

   ```sql
   select id, email_verified, last_sign_in_at, disabled_at, suspended_at, deleted_at from users where primary_email = '<address>';
   select occurred_at, action, outcome, details->>'reason' as reason from audit_events
     where org_id is null and (target_id = '<user id>' or actor_id = '<user id>') and action like 'auth.%'
     order by occurred_at desc limit 20;
   ```

   A failure that happens before the person is known (`state_invalid`, `binding_mismatch`, `token_invalid`, the
   provider's errors) is anonymous: find it by its time, `select occurred_at, details->>'reason' from audit_events
   where action = 'auth.sign_in.failed' and actor_type = 'anonymous' and occurred_at > now() - interval '1 hour'`.
   Do not copy the address into the ticket's public reply or a log; the user id is enough from here on.
3. By the code (the full table is in [sign-in.md](../cloud/sign-in.md#errors-on-sign-inerror)):

| Code | What to do |
|---|---|
| `provider_unavailable`, `provider_error` | The account server (or the organisation's provider) did not answer or refused. One person: ask them to try again; everyone: [api-availability.md](api-availability.md) and the provider's owner. |
| `state_invalid`, `binding_mismatch` | The sign-in took longer than 10 minutes, was opened twice, or the browser blocks cookies. Ask them to start again in one tab, with cookies allowed for the site. |
| `token_invalid` | The provider's answer did not verify. One person: try again; many: a configuration change (issuer, client, clock), page the PLT-03 owner. |
| `denied` | They declined at the provider. Nothing to fix. |
| `account_exists` | Another account already has this email (no linking by email). Find which one; the person may have signed up twice with different providers. Merging accounts is not offered: escalate. |
| `user_disabled` | The account was disabled (OPS-07's deletion, OPS-13). `disabled_at` and the audit rows say by what. A deletion in progress is not undone here ([privacy-requests.md](privacy-requests.md)). |
| `account_suspended` | An operator suspended the person ([abuse.md](abuse.md)). Only the suspension's owner lifts it. |
| `domain_not_allowed` | Their email is not a verified address of a domain the environment allows (`PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS`, beta). Tell them which address to use, or add them to the beta (OPS-10). |
| `signup_limited` | Too many new accounts from their address in an hour (OPS-13). Existing accounts still sign in; a new one can try again in an hour. |
| `sso_unavailable`, `attribute_missing`, `seats_full` | Their organisation's single sign-on: no active provider, the provider sent no email, or no free seat. An owner of the organisation fixes it ([sso.md](sso.md)). |

## Path A: the Nexgile account server (D4 as built today)

platform-api signs people in at the Nexgile account server (`PLATFORM_OIDC_ISSUER`). Everything about the
credentials is there:

- **Forgotten password, lost second factor, locked account:** the account server's own recovery, from its sign-in page.
  Support cannot do it; when that recovery fails, hand the ticket to the account server's owner (outside this
  repository) with the person's user id, never their password or a code.
- **A changed email address:** the account server's email is the one platform-api takes at each sign-in. A person who
  changed it there and now gets `account_exists` has two accounts: escalate.
- **No access to their email any more:** only the account server can verify the person another way. Escalate to its
  owner; do not change `users.primary_email` in the database.

## Path B: sign-in built into platform-api (if D4 decides so)

Not built. If D4 moves sign-in into platform-api, PLT-03 adds its own recovery (a reset link to the verified address,
and a second-factor reset after identity checks), and this section gets its steps in the same change. Until then a
request that assumes it ("reset my Nexgile password") is answered with path A.

## Organisations with single sign-on

- A member of an organisation that enforces single sign-on recovers at the organisation's provider, through their own
  IT team. Support only checks that the organisation's provider is active ([sso.md](sso.md)).
- The organisation's provider is broken for everyone: its owners still sign in through the default sign-in (the
  break-glass, recorded and told to the other owners) and can fix the provider's settings or turn enforcement off.
  Point them to [single-sign-on.md](../cloud/single-sign-on.md#enforcement).
- An owner who cannot sign in either way: verify them as above with another owner of the organisation, then escalate.

## When to escalate

- The request may be an account takeover (a new address asks for access, pressure to act fast, a mismatch with the
  account): [security-incident.md](security-incident.md), SEV2.
- Many people get the same code within minutes: page the PLT-03 owner (PLT-18 for single sign-on codes).
- `account_exists` or a lost email: the PLT-03 owner and the account server's owner; nothing is changed in the
  database by hand.
