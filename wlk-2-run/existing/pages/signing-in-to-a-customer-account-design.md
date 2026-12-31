---
inclusion: manual
kind: system-design
scope: feature
feature: signing-in-to-a-customer-account
---

# Signing in to a customer account design

This is the design of the feature Signing in to a customer account.

## Overview

This module checks an email address and password, counts wrong passwords, blocks an account for 10 minutes after five wrong ones in a row, opens a 21-day session and resolves a session token back to an account. It meets REQ-ACC-SIGN-001, REQ-ACC-SIGN-002 and REQ-ACC-SIGN-003. Creating an account, resetting a password and deleting an account are separate designs. The main files are #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L6-L25]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L5-L28]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L10-L25]].

## Architecture

```mermaid
flowchart LR
  Browser[Customer browser] --> Shop[Shop web app]
  Shop -->|POST /sessions| Accounts[Accounts service]
  Shop -->|GET /me with x-session| Accounts
  Accounts --> SignIn[sign-in and sessions]
  SignIn --> Tables[(accounts, emails, sessions)]
  Shop -->|basket merge| Basket[Basket service]
```

The boxes are the customer browser; the shop web app with its Sign in page, `enter` helper and menu #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L10-L25]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L27-L35]]; the accounts service #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/main.ts#L16]]; the sign-in and session functions #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L12-L25]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L15-L28]]; the accounts, emails and sessions tables #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L12-L14]]; and the basket service.

## Components and Interfaces

- **Sign in page** (`signInPage`): `GET /sign-in` shows the title "Sign in", required Email and Password inputs, the button "Sign in", a hidden `back` from the query or `/`, and links "New here? Make an account" (carrying the same `back`) and "I forgot my password" (AC-ACC-SIGN-001.1 to AC-ACC-SIGN-001.4) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L7-L12]].
- **Shop sign-in handler** (`signIn = enter('/sessions')`): drops `back`, posts the form to `POST /sessions` on the accounts service, merges the visitor basket only if `visitor.customer` is null, and redirects to `back` or `/` with the session cookie (AC-ACC-SIGN-001.16, AC-ACC-SIGN-001.17) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L18-L25]].
- **Accounts route** `POST /sessions`: reads `{email, password}`, substitutes `''` for missing fields, calls `signIn`, and passes the account id to `opened`, which calls `openSession` and returns `{token, account: shownAccount(...)}` (AC-ACC-SIGN-001.5, AC-ACC-SIGN-001.8) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L29-L35]].
- **`signIn(tables, clock, email, password)`**: looks up the account by normalised email, refuses an unknown one, refuses while blocked, verifies the password, resets the wrong-try count after a correct sign-in, or increments it and sets the block at five (AC-ACC-SIGN-001.5 to AC-ACC-SIGN-001.13, REQ-ACC-SIGN-002, REQ-ACC-SIGN-003) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L6-L25]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L34-L39]].
- **Sessions**: `openSession` writes `{id: newToken(), accountId, endsAt: now + SESSION_DAYS * DAY}` with `SESSION_DAYS = 21`; `accountIdOf` returns the account id only while `endsAt` is not past; `endSessions` removes every row for an account for other features (AC-ACC-SIGN-001.5, AC-ACC-SIGN-001.14, AC-ACC-SIGN-001.15, REQ-ACC-SIGN-002) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L5-L28]]. Time comparison is `<= now`, so exactly at `endsAt` the session is past #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/clock.ts#L19]].
- **Session check on requests**: `signedIn` reads `x-session` and calls `accountIdOf`, throwing `notFound('session')` when no account id comes back (AC-ACC-SIGN-001.15) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L24-L28]].
- **Visitor lookup**: `visitorOf` calls `GET /me` with the session cookie and catches failure as not signed in #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L25-L35]]; the menu uses that result #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/show.ts#L7]].

## Data Models

- **Account sign-in state** (`accounts` table): `wrongTries: number` and `blockedUntil: string | null` are on the Account record #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L18-L20]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L12]]. The email index maps a normalised email address to the account id #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L23-L27]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L13]].
- **Session** (`sessions` table, id text primary key): `id` is the token in the cookie, `accountId`, `endsAt` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L8-L13]]. Rows are never deleted by age; only a lookup after `endsAt` rejects them #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L21-L24]].
- **Response account**: `shownAccount` limits the answer to id, email, name and address #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L41-L42]].
- **Clock**: all time limits use the injected `Clock`; `isPast` is `new Date(iso).getTime() <= clock.now().getTime()` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/clock.ts#L19-L21]].

## Error Handling

- **Unknown email**: `accountOf` returns null and `signIn` throws `wrong_sign_in` with status 401 and "The email address or the password is not right." (AC-ACC-SIGN-001.6) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L9-L14]].
- **Wrong password**: verification fails, the count is changed and `wrong()` is thrown with the same status 401 and words (AC-ACC-SIGN-001.7 to AC-ACC-SIGN-001.9) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L16-L24]]. A missing password becomes `''` and follows the same path as a wrong password (AC-ACC-SIGN-001.8) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L34]].
- **Fifth wrong password**: `wrongTries >= 5` writes `wrongTries: 0` and `blockedUntil: now + 10 minutes`, then throws the same 401 (AC-ACC-SIGN-001.10) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L6-L7]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L20-L24]].
- **While blocked**: a check before password verification refuses any attempt, including a correct password, with status 429 and "There were 5 wrong passwords in a row. Please wait 10 minutes." (AC-ACC-SIGN-001.11, REQ-ACC-SIGN-003) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L15]]. Once the clock has reached `blockedUntil`, `!isPast` is false and the correct password is accepted again (AC-ACC-SIGN-001.12) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L15]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/clock.ts#L19]].
- **Correct password after earlier failures**: if `wrongTries > 0`, the count is set to 0 and `blockedUntil` to null, then the account is returned (AC-ACC-SIGN-001.13) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L16-L18]].
- **Session check**: unknown or expired token gives `notFound('session')` with status 404 and "We do not know this session." (AC-ACC-SIGN-001.15) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L24-L28]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/refused.ts#L8]].
- **Service failures and cookie**: accounts or basket service failures and the cookie details are in the design of Managing a customer account; a refused sign-in returns to the referring page with the message #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L16-L34]].

## Testing Strategy

- `test/accounts.test.ts` checks five wrong passwords then a `blocked` refusal for the correct password, and that 10 minutes later sign-in succeeds #[[file:quillfern-dev18-jdkql/quillfern-shop//test/accounts.test.ts#L22-L28]]. It also checks that an unknown address gives `wrong_sign_in` and the same refusal as a wrong password #[[file:quillfern-dev18-jdkql/quillfern-shop//test/accounts.test.ts#L48-L53]].
- `test/pages.test.ts` shows the checkout sends a visitor to sign-in with "Please sign in first." #[[file:quillfern-dev18-jdkql/quillfern-shop//test/pages.test.ts#L33]], that registering returns to checkout #[[file:quillfern-dev18-jdkql/quillfern-shop//test/pages.test.ts#L34-L35]], and that ended sessions return forms to the order page #[[file:quillfern-dev18-jdkql/quillfern-shop//test/pages.test.ts#L82-L86]].
- Check by hand: a session at exactly 21 days is rejected; every sign-in leaves earlier sessions open; the blocked message when part of the 10 minutes has passed; the two page links and required marks; signing in while already signed in does not merge the basket. Tests were not run for this document.

## Decisions

- Sessions last 21 days: commit 7fae0e5 (2026-03-05, "People stay signed in for three weeks, not two") changed `SESSION_DAYS` from 14 to 21 #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L5-L6]]. The commit gives no reason beyond its title.
- Five wrong passwords and a 10-minute block are stated by ticket SHP-33 ("After five wrong ones in a row the account is closed for 10 minutes.") and encoded as `MOST_WRONG_TRIES = 5` and `BLOCKED_MINUTES = 10` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L6-L7]]. Why these numbers were chosen is not recorded.
- The same words are used for an unknown address and a wrong password on purpose: the helper is documented "The same words for an unknown address and a wrong password." #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L9-L10]] and the test is named "nobody learns whether an address has an account" #[[file:quillfern-dev18-jdkql/quillfern-shop//test/accounts.test.ts#L48-L53]].

## What is not known

- Why a session lasts 21 days and why the block is 5 tries and 10 minutes is not recorded; the product owner may know.
- The blocked message always states 10 minutes even when less remains #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L15]]; whether that wording is intended is not stated.
- Expired sessions stay in the `sessions` table and are only rejected when read #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L21-L24]]; whether a later cleanup is intended is not stated.