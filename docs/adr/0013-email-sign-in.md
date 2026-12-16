# 0013. Built-in sign-in by email beside the account server

- Status: Proposed
- Date: 2026-12-16
- Decision: D13
- Decided by: Aryan (owner)
- Decision record:

## Context

ADR 0004 chose an OIDC client pointed at the Nexgile account server, and said to look again "if the account server cannot give a web client before the first staging sign-in". That happened: on 2026-12-16 staging was applied from `infra/tofu/envs/staging`, `accounts.nexgile.com` did not resolve (NXDOMAIN), and every sign-in ended at `/sign-in?error=provider_unavailable` (`apps/platform-api/src/modules/identity/handlers.ts`). Nobody could sign up, so nobody could create an organisation or invite anyone.

Everything after the sign-in already exists in platform-api: organisations, members, roles and invitations (PLT-04, `apps/platform-api/src/modules/orgs/`), and email goes out through `EmailProvider` (PLT-12, `apps/platform-api/src/notifications/email/provider.ts`; SMTP in staging). Only the proof of who a person is was missing. Aryan asked on 2026-12-16 for sign-ups that do not need single sign-on, with an email address.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| (a) Wait for the account server | Nothing in the code | One Nexgile account for licence, desktop and cloud | No date; staging cannot be tested by anyone |
| (b) A code sent by email, built into platform-api, beside the OIDC provider | Three routes, one table, one email, one form; the abuse limits are ours | Sign-up and sign-in with what a deployment already has; no password to store | Sign-in depends on email delivery; whoever holds the mailbox holds the account; a second kind of account beside the licence account |
| (c) Email and password, built in | Password storage, reset, breach checks, lockouts | Sign-in without waiting for an email | The most security-critical code to own; the reset by email makes the mailbox the real factor anyway |
| (d) A hosted identity provider | Fees per active person, a subprocessor (OPS-14), a purchase | Mature sign-in and MFA quickly | Lock-in; a purchase decision first |

## Recommendation

Option (b), beside the OIDC provider and not in its place: a deployment offers the account server, the sign-in by email, or both.

- **Routes** (`packages/platform-client/src/schemas/auth.ts`, `apps/platform-api/src/modules/identity/email-handlers.ts`): `auth.methods` says what the deployment offers; `auth.email.start` sends the code; `auth.email.verify` takes it and sets the session cookie. Signing up and signing in are the same two requests: a first sign-in makes the account, under the same refusals as every first sign-in (`cloud.signup`, the beta allow-list, new accounts per address, allowed domains, a disabled or suspended person).
- **Setting**: `PLATFORM_EMAIL_SIGNIN`, on by default. `PLATFORM_OIDC_CLIENT_ID` is required in staging and production only when it is off. Without a client, `GET /api/v1/auth/sign-in` goes to the page's email form.
- **The code**: 8 digits, good for 10 minutes, 5 tries and one sign-in. Only the SHA-256 of the browser binding token and the code is stored (`packages/db/migrations/0082_email_sign_in.sql`). The code works only in the browser that asked, by PLT-03's binding cookie, so a code read from a mailbox or a screen signs nobody in elsewhere, and nobody is signed in to another person's account by a link (login CSRF). The email's button opens `/sign-in#code=<code>`: after `#`, so it reaches no server log.
- **Why 8 digits**: 5 tries a code and at most 20 codes a day for one address are 100 guesses a day at one account, 1 in 1,000,000 a day. With 6 digits it would be 1 in 10,000 a day.
- **Limits** (`docs/cloud/limits.md`): codes for one address 5 in 15 minutes and 20 a day; codes asked from one caller address 60 an hour; both routes 10 and 20 a minute per caller address; wrong codes count in the lockout of PLT-03's callback (10 failures in 10 minutes).
- **The email** is sent by the request itself, not through the outbox: the outbox belongs to an organisation and keeps what it sends, and a code is kept nowhere. Every address gets the same answer; an address on the suppression list for a bounce or a complaint gets no email.
- **The identity**: provider `email`, subject the address in lower case. It joins an existing person only when that person's primary address is verified; otherwise the sign-in is refused with `account_exists`, so nobody takes over an account made with an address its maker never proved (`apps/platform-api/src/modules/identity/store.ts`).
- **Single sign-on (PLT-18)** is unchanged: the form asks discovery first and sends an address of such an organisation to its provider, and `sso_required` still refuses a session that did not come from it.

## Decision

Not decided yet on #378; build the default under Until accepted. Aryan asked for it during the staging setup of 2026-12-16; this ADR becomes Accepted when a comment on #378 records that.

## Consequences

- Staging runs without a client at the account server: `/sign-in` and `/sign-up` show an email field, and the account buttons show only on a deployment that has a client (`apps/web/src/pages/EmailSignIn.tsx`).
- Sign-in depends on email delivery. Staging sends through SES, which delivers only to verified addresses until AWS grants production access.
- The mailbox is the only factor: there is no MFA of our own. An organisation that needs more requires its own identity provider (PLT-18).
- An account made by email has no name until its person sets one: the welcome page asks once and the account page has the field (`PATCH /api/v1/me`, audit `user.name_changed`). A name the account server gives at a later sign-in replaces it. Its address cannot be changed (the subject is the address).
- When the account server exists, an account made by email and an identity of the account server with the same address do not join on their own (PLT-03's `account_exists`); linking them needs its own step.
- platform-api now owns security-critical sign-in code: `apps/platform-api/test/email-sign-in.integration.ts` covers the code's lifetime, tries and browser binding, the limits, the suppression list and the logs.

## Issues this unblocks

PLT-03 and WEB-03 (a sign-in that works on staging), OPS-02 (staging can be tested by people).

## Until accepted

A code sent by email, built into platform-api, beside the OIDC provider: on by default (`PLATFORM_EMAIL_SIGNIN`), with the limits above. A deployment that must not offer it sets `PLATFORM_EMAIL_SIGNIN=false` and a client at the account server.

## How to revisit

Look at this again when the account server exists (whether the sign-in by email stays, and how the two kinds of account link), before production opens sign-up (MFA or passkeys of our own), and if `auth_email_codes_total` or the lockout shows abuse. ADR 0004 stays as it is until this one is accepted; a changed decision gets a new ADR.
