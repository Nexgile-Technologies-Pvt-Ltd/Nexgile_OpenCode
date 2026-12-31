---
inclusion: manual
kind: system-design
scope: feature
feature: resetting-a-forgotten-password
---

# Resetting a forgotten password design

This is the design of the feature Resetting a forgotten password.

## Overview

This module stores a one-hour, one-use reset link for an existing account, writes the email with the link into the shop's message table, and replaces the account's password with a new one while ending all its sessions. It meets REQ-ACC-PWD-001, REQ-ACC-PWD-002 and REQ-ACC-PWD-003. Normal sign-in is a separate design. The main files are #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L11-L36]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/texts.ts#L19]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L47-L61]].

## Architecture

```mermaid
flowchart LR
  Browser[Customer browser] --> Shop[Shop web app]
  Shop -->|POST /password/forgotten| Accounts[Accounts service]
  Shop -->|POST /password/new| Accounts
  Accounts --> Reset[askForReset and resetPassword]
  Reset --> Tables[(accounts, sessions, reset_links, messages)]
  Mail[Mail server of the company] --> Tables
```

The boxes are the customer browser; the shop web app's two "A new password" pages and handlers #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L57-L60]]; the accounts service #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/main.ts#L11-L16]]; the reset functions #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L20-L36]]; the accounts, sessions, reset_links and messages tables #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L12-L16]]; and the mail server of the company, which takes messages from the `messages` table #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L12-L16]].

## Components and Interfaces

- **Password request page** (`forgottenPage`): `GET /password` shows the title "A new password", the required Email field and the button "Send me a link" (AC-ACC-PWD-001.1) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L7-L7]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L47-L47]].
- **Send link handler** (`sendLink`): `POST /password` posts the email to `POST /password/forgotten` and sends the visitor to `/sign-in` with "If there is an account with this address, a link is on its way." regardless of the service's answer (AC-ACC-PWD-001.6) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L49-L52]].
- **`POST /password/forgotten`**: reads `email` (missing becomes `''`), calls `askForReset`, and always returns `{sent: true}` (AC-ACC-PWD-001.4, AC-ACC-PWD-001.5) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L49-L52]].
- **`askForReset(tables, links, outbox, clock, email)`**: finds the account by normalised email; if none, returns without writing; otherwise stores `{id: newToken(), accountId, endsAt: now + LINK_HOURS * HOUR}` in `reset_links` and sends `resetMessage(link.id)` to the account's stored email with `outbox.send` (AC-ACC-PWD-001.2 to AC-ACC-PWD-001.5, AC-ACC-PWD-001.7, REQ-ACC-PWD-003) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L11-L27]].
- **New password page** (`newPasswordPage`): `GET /password/new?token=...` shows the title "A new password", a hidden `token` taken from the query, the required "New password, at least 10 characters" field and the button "Save" (AC-ACC-PWD-002.1) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L54-L55]].
- **New password handler** (`newPassword`): `POST /password/new` posts `{token, password}` to the accounts service and sends the visitor to `/sign-in` with "Your new password counts from now on." on success (AC-ACC-PWD-002.11) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L57-L61]].
- **`resetPassword(tables, links, sessions, clock, token, password)`**: hashes the password first (so a short one fails before touching the link), removes the link with `links.remove(token)` which atomically takes a record out, refuses a missing or expired link, then changes the account and ends its sessions (AC-ACC-PWD-002.2 to AC-ACC-PWD-002.13) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L29-L36]].
- **Email text** (`resetMessage`): subject "A new password" and text with `SHOP_ADDRESS`, `/password/new?token=`, the token, and the sentences about one hour and doing nothing (AC-ACC-PWD-001.3) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/texts.ts#L19]].
- **Settings**: `SHOP_ADDRESS` is read when `resetMessage` builds the link #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/texts.ts#L19]]; the shop uses `ACCOUNTS_URL` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/services.ts#L18]].

## Data Models

- **ResetLink** (`reset_links` table, id text primary key, jsonb data): `id` is the secret token, `accountId`, `endsAt` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L13-L18]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L15]]. `link.id` is the token, so the table primary key enforces one record per token.
- **Message** (`messages` table): `id`, `to`, `at`, `subject`, `text` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L6-L10]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L16]]. `outbox.send` writes one row with `id: newId()`, `to`, `at` and the text fields #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L18-L22]].
- **Account** (`accounts` table): `passwordHash`, `wrongTries` and `blockedUntil` are replaced by the hash of the new password, 0 and null #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L31-L34]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L14-L20]].
- **Session** (`sessions` table): every row with the account id is removed by `endSessions` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L26-L28]].

## Error Handling

- **Unknown or empty email**: `accountOf` returns null and `askForReset` returns without writing a message; the route still answers `{sent: true}` and the shop shows the same message (AC-ACC-PWD-001.4, AC-ACC-PWD-001.5, AC-ACC-PWD-001.6) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L21-L23]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L49-L52]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L49-L52]].
- **Missing, used or expired link**: `links.remove(token)` returns null when the token is unknown or already used, and `isPast(endsAt, clock)` is true at exactly the end time; both paths throw `link_ended` with default status 409 and "This link has ended. Please ask for a new one." (AC-ACC-PWD-002.2, AC-ACC-PWD-002.5, AC-ACC-PWD-002.6) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L32-L33]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/clock.ts#L19]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/refused.ts#L2-L4]].
- **Short or empty new password**: `hashed` throws `wrong_input` with status 400 and "A password has at least 10 characters." before `links.remove`, so the link stays stored and usable (AC-ACC-PWD-002.7, AC-ACC-PWD-002.8) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/passwords.ts#L3-L8]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L30-L32]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/refused.ts#L10]].
- **Two uses at once**: `links.remove` is a single delete returning the removed record, so one request gets the link and the other gets null and `link_ended` (AC-ACC-PWD-002.12) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L32-L33]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/table.ts#L15-L16]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L23]].
- **Account already deleted**: `tables.accounts.change(link.accountId, ...)` returns null for a missing account and the return value is ignored; the link has already been removed, sessions are ended for the old id, and the route returns `{changed: true}` (AC-ACC-PWD-002.13) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L32-L35]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L56]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L20-L21]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L43]].
- **Ending sessions**: `endSessions` removes every session row whose `accountId` matches, so all devices are signed out and old tokens answer 404 on later checks (AC-ACC-PWD-002.9, AC-ACC-PWD-002.10) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L26-L28]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L24-L28]].
- **Service failures**: a missing accounts service on either form returns to the referring page with the 503 message as designed for Managing a customer account #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L17-L34]].

## Testing Strategy

- `test/accounts.test.ts` checks that the reset email starts with `Open http://shop.test/password/new?token=`, that a link changes the password and old session tokens stop working, that reusing the link gives `link_ended`, that one hour after the request the link gives `link_ended`, and that an unknown address answers `{sent: true}` with no email #[[file:quillfern-dev18-jdkql/quillfern-shop//test/accounts.test.ts#L30-L53]].
- No automated test drives the two shop pages or checks the exact page labels; check them in a browser. Check by hand: an empty email, a short password leaving the link usable, two link requests both working until used or expired, and a link whose account was deleted. Tests were not run for this document.

## Decisions

- The reset link came in commit 2ca6c41 (2025-02-20, "A link for a new password (SHP-32)") and the message for an ended link was changed in commit 1fc970f (2026-10-22, "A link that has ended says so (SHP-32)") from "This link does not work." to "This link has ended. Please ask for a new one." #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L21-L36]].
- Ticket SHP-32 states: "It works once and for one hour. The page must not say whether we know the address." The email is written to the shared `messages` table because the mail server of the company takes every email of the shop from there #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L12-L16]]. The reason for one hour is not recorded.

## What is not known

- Why a link lasts one hour and why expired links stay stored until somebody tries them is not recorded; the product owner may know.
- Whether a reset link whose account was deleted should keep answering `{changed: true}` is open on the feature page as a flag; the product owner can decide.
- Why the deletion of the account record returns null silently and no check follows #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L34]] is not stated anywhere.