---
inclusion: manual
kind: system-design
scope: feature
feature: managing-a-customer-account
---

# Managing a customer account design

This is the design of the feature Managing a customer account.

## Overview

This module covers My account, the menu, signing out, the shared shop-side steps after a visitor signs in or makes an account, and the account record that pages may see. It meets REQ-ACC-001, REQ-ACC-002 and the rules REQ-ACC-003 to REQ-009. It does not design creating an account, checking a password at sign-in, resetting a forgotten password or deleting an account; those are separate designs. The main files are #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L10-L45]], #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L25-L40]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L22-L44]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L3-L42]].

## Architecture

```mermaid
flowchart LR
  Browser[Customer browser] --> Shop[Shop web app]
  Shop -->|GET /me, DELETE /sessions, PUT /me/address| Accounts[Accounts service]
  Accounts --> Tables[(accounts, emails, sessions)]
  Shop -->|POST /baskets/:id/merge| Basket[Basket service]
  Checkout[Checkout page] -->|PUT /me/address| Accounts
```

The boxes are the customer browser; the shop web app #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L50-L60]]; the accounts service #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/main.ts#L11-L16]]; the accounts, emails and sessions tables #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L12-L14]]; the basket service, called from the shop's enter helper #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L18-L23]]; and the checkout page inside the shop web app #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L27-L35]].

## Components and Interfaces

- **My account page** (shop web app): `GET /account` renders `accountPage`. Without a signed-in visitor it redirects to Sign in with the path `/account` as `back`; with a customer it shows the name and email and the forms to sign out and delete the account (AC-ACC-001.1, AC-ACC-001.4) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L27-L34]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L39-L40]].
- **Visitor lookup** (shop web app): `visitorOf` takes the `session` cookie, calls `GET /me` with `x-session`, and turns any failure into "not signed in" (AC-ACC-001.5) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L27-L35]]. The menu reads that visitor: signed in shows "My orders" and "My account", otherwise "Sign in" (AC-ACC-001.2, AC-ACC-001.3) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/show.ts#L5-L10]].
- **Accounts HTTP interface** (accounts service): `GET /me` returns the shown account or 404; `DELETE /sessions` removes the session named in `x-session` and answers `{signedOut: true}`; `PUT /me/address` stores a `HomeAddress` on the signed-in account and returns the shown account #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L24-L44]]. `signedIn` requires a session token that `accountIdOf` still accepts, else 404 "We do not know this session." (AC-ACC-001.6) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L24-L28]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L21-L24]]. The account answer is `shownAccount`, limited to id, email, name and address (AC-ACC-001.8) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L41-L42]].
- **Sign out** (shop web app and accounts service): `signOut` calls `DELETE /sessions` when a session is present, then redirects to `/` with an empty session cookie (AC-ACC-002.1, AC-ACC-002.5) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L36-L39]]. The accounts route removes only the presented token and always answers `{signedOut: true}` (AC-ACC-002.2 to AC-ACC-002.4) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L37-L40]].
- **Shared shop form path** (`enter`): reads the form, posts to `/sessions` or `/accounts`, asks the basket service to merge the visitor basket when the visitor is not already signed in, and redirects to `back` only for a single-slash internal path (REQ-ACC-004, REQ-ACC-005) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L18-L23]]. The cookie is named `session` and built as HttpOnly, SameSite=Lax, Path=/, Max-Age days×86400 (REQ-ACC-006) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L25]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/forms.ts#L21]].
- **Settings**: the shop uses `ACCOUNTS_URL` and `BASKET_URL` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/services.ts#L13-L19]]; the accounts service uses `ORDERS_URL` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/main.ts#L16]]. Values are not written here.

## Data Models

- **Account** (`accounts` table, id text primary key, data jsonb): `id`, `email`, `name`, `passwordHash`, `address: HomeAddress | null`, `madeAt`, `wrongTries`, `blockedUntil` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L10-L21]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L12]].
- **EmailOwner** (`emails` table, id text primary key): `id` is the normalised email address from `emailKey` (trimmed, small letters), `accountId` points at one account; the table keeps one row per address (AC-ACC-003) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L23-L27]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L34]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L13]].
- **Session** (`sessions` table, id text primary key): `id` is the token in the cookie, `accountId`, and `endsAt` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L8-L13]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L14]]. A session is accepted while `endsAt` is later than the clock; exactly at `endsAt` it is past #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L21-L24]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/clock.ts#L19]].
- **HomeAddress**: `name`, `street`, `postcode`, `town` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L3-L8]]. The account service stores and returns it as sent; the order service checks its length and five-digit postcode at checkout #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/address.ts#L4-L16]].

## Error Handling

- **No valid session**: accounts routes throw `notFound('session')`, which gives status 404 and the message "We do not know this session." (AC-ACC-001.6) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L24-L28]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/refused.ts#L8]].
- **Account missing after a valid session**: `need(..., 'account')` gives status 404 and "We do not know this account." (AC-ACC-001.7) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L36]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/refused.ts#L12-L14]].
- **Accounts service quiet when reading a page**: `visitorOf` catches the rejection and treats the visitor as not signed in (AC-ACC-001.5) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L30-L34]].
- **Accounts service quiet on a form**: the neighbour waits 10 seconds and throws a 503 refusal "A part of the shop (accounts) does not answer at the moment. Please try again in a minute."; the shop's POST handler catches it and redirects back to the referring page with the message (REQ-ACC-008, REQ-ACC-009) #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L8-L18]], #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/services.ts#L18]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L16-L34]].
- **Basket service quiet during sign-in or making an account**: the same 10-second refusal with `basket` in the message is shown on the referring page and the redirect that would set the session cookie is not reached (REQ-ACC-007) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L20-L22]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L18]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/services.ts#L15]]. The sign-in or registration POST to the accounts service has already succeeded at that point, so its new row in `sessions` remains without a cookie; signing in again opens another session.
- **Refused form**: any `Refused` error on a POST returns 303 to `referer` (or `/`) with `message` set to the refusal text, and a non-POST failure shows a page with the message and status (REQ-ACC-008) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L16-L34]].

## Testing Strategy

- `test/accounts.test.ts` exercises the accounts service without the shop pages: unique email and short password (lines 15-20), the 5-try 10-minute block (lines 22-28), the reset link (lines 30-46), unknown-address answers (lines 48-53) and account deletion (lines 55-62) #[[file:quillfern-dev18-jdkql/quillfern-shop//test/accounts.test.ts#L15-L62]].
- `test/pages.test.ts` drives the shop pages with cookies: the registration page keeps `back=/checkout` (line 34) and returns to checkout after registering (line 35), and ended sessions return to the order page rather than a form (lines 82-86) #[[file:quillfern-dev18-jdkql/quillfern-shop//test/pages.test.ts#L33-L35]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//test/pages.test.ts#L82-L86]].
- No automated test opens My account, checks the signed-in menu or signs out; check those in a browser. No test simulates a removed accounts or basket service; check the two 503 paths and the missing-session-cookie behaviour by hand. Tests were not run for this document.

## Decisions

- Accounts, sign-in and the shared `enter` path arrived in commit 10b50ed (2025-02-18, "Accounts and sign-in") #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L18-L23]]. The commit message gives no reason for the back-path check or for normalising email addresses to small letters #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L34]].
- Sessions last 21 days: commit 7fae0e5 (2026-03-05, "People stay signed in for three weeks, not two") changed `SESSION_DAYS` from 14 to 21 #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L5-L6]]. The commit gives no reason beyond its title.

## What is not known

- Why a session lasts 21 days and why five wrong passwords block an account for 10 minutes is not recorded in the code or commits; the product owner may know.
- Whether the missing cleanup of sessions after their end time is intended is not stated; expired sessions stay in `sessions` and are only rejected when read #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L21-L24]].