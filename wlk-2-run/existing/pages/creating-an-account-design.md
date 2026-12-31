---
inclusion: manual
kind: system-design
scope: feature
feature: creating-an-account
---

# Creating an account design

This is the design of the feature Creating an account.

## Overview

This module turns the Make an account form into one account record, one email-address record and a new session. It meets REQ-ACC-NEW-001 and REQ-ACC-NEW-002. Signing in later, resetting the password and deleting the account are separate designs. The main files are #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/register.ts#L14-L24]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/passwords.ts#L3-L8]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L14-L25]].

## Architecture

```mermaid
flowchart LR
  Browser[Customer browser] --> Shop[Shop web app]
  Shop -->|POST /accounts| Accounts[Accounts service]
  Accounts --> Tables[(accounts, emails, sessions)]
  Shop -->|POST /baskets/:id/merge| Basket[Basket service]
```

The boxes are the customer browser; the shop web app with its `registerPage` and `register` handlers #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L52-L53]]; the accounts service #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/main.ts#L16]]; the accounts, emails and sessions tables #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L12-L14]]; and the basket service called by the shared enter helper #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L18-L23]].

## Components and Interfaces

- **Make an account page** (`registerPage`): `GET /register` shows the title "Make an account", required Name, Email and "Password, at least 10 characters" inputs, the button "Make the account" and a hidden `back` from the query or `/` (AC-ACC-NEW-001.1, AC-ACC-NEW-001.2) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L7-L15]]. Its link on the Sign in page carries the same `back` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L12]].
- **Shop registration handler** (`register = enter('/accounts')`): reads the form, drops `back`, posts the remaining fields to `POST /accounts` on the accounts service, then asks the basket service to merge the visitor basket and redirects with the session cookie (AC-ACC-NEW-001.12, REQ-ACC-NEW-002) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L18-L25]].
- **Accounts route** `POST /accounts`: reads a partial `Registration` body, calls `register(deps, clock, body)` and passes the new account id to `opened`, which opens a session and returns `{token, account: shownAccount(...)}` (AC-ACC-NEW-001.11) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L29-L31]].
- **`register(tables, clock, given)`**: normalises email with `emailKey` and trims the name, checks email, name and password in that order, hashes the password with `hashed`, builds the `Account`, reserves the email with `emails.add`, stores the account and returns it (AC-ACC-NEW-001.3 to AC-ACC-NEW-001.10) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/register.ts#L14-L23]].
- **`emailKey`**: `email.trim().toLowerCase()` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L34]]. **`isEmail`**: `/^[^\s@]+@[^\s@]+\.[^\s@]+$/` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/plain-text.ts#L4]].
- **`hashed(password)` and `isRight`**: refuse missing or shorter than 10 with `wrongInput` and hash with `Bun.password.hash`; verify with `Bun.password.verify` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/passwords.ts#L3-L10]].

## Data Models

- **Account** (`accounts` table, id text primary key, jsonb data): `id: newId()` (UUID), `email` normalised, `name` trimmed, `passwordHash` from `Bun.password.hash`, `address: null`, `madeAt` from the clock, `wrongTries: 0`, `blockedUntil: null` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/register.ts#L20]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L10-L21]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L12]].
- **EmailOwner** (`emails` table): row id is the normalised email address, which is the table's text primary key; `accountId` is the new account id. `emails.add` is the uniqueness check and inserts only when absent #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/register.ts#L21-L22]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/table.ts#L11-L12]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L15]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L13]]. The postgres implementation is `insert ... on conflict (id) do nothing returning id` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L15]].
- **Session** (`sessions` table): new token, `accountId`, `endsAt = now + 21 days` via `openSession` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L15-L18]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L14]]. The response carries the token and `shownAccount` only; no password hash is returned #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L41-L42]].
- **REQ-ACC-NEW-002**: `address` starts as `null` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/register.ts#L20]].

## Error Handling

- **Wrong email**: `wrongInput` gives status 400 and "Please enter an email address." (AC-ACC-NEW-001.3) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/register.ts#L17]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/refused.ts#L10]].
- **Empty name after trimming**: status 400 and "Please enter your name." (AC-ACC-NEW-001.4) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/register.ts#L16-L18]].
- **Missing or short password**: status 400 and "A password has at least 10 characters."; exactly 10 characters passes because the check is `length < 10` (AC-ACC-NEW-001.5, AC-ACC-NEW-001.6) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/passwords.ts#L3-L6]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/refused.ts#L10]].
- **Several wrong fields**: the checks run email, then name, then password, so the first wrong one's message is the one returned (AC-ACC-NEW-001.7) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/register.ts#L17-L19]].
- **Existing address**: `emails.add` returns false and the route refuses with `known_email`, default status 409, message "There is an account with this email address already. You can sign in, or ask for a new password."; because the address is the primary key and `add` is atomic, two simultaneous attempts produce one account and one refusal (AC-ACC-NEW-001.9, AC-ACC-NEW-001.10) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/register.ts#L21]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/refused.ts#L2-L4]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L15]].
- **Shop-side refusals and service failures**: a refusal from the accounts service returns to the referring page with the message, and a missing basket service shows its 503 message without setting the cookie; both are in the design of Managing a customer account (REQ-ACC-008, REQ-ACC-009, REQ-ACC-007) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L17-L34]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L18-L23]].

## Testing Strategy

- `test/accounts.test.ts` checks that registration normalises the email address to small letters, refuses a second account for the same address in other capitals with `known_email`, and refuses a short password with `wrong_input` #[[file:quillfern-dev18-jdkql/quillfern-shop//test/accounts.test.ts#L15-L20]].
- `test/pages.test.ts` checks the Make an account page keeps `back=/checkout` and returns to Checkout after registering through the shop #[[file:quillfern-dev18-jdkql/quillfern-shop//test/pages.test.ts#L33-L35]].
- Check by hand: a password of exactly 10 characters, an email without `@` or without a dot after it, a name of only spaces, two simultaneous registrations for one address, and that no email is sent. Tests were not run for this document.

## Decisions

- Account creation arrived in commit 10b50ed (2025-02-18, "Accounts and sign-in") #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/register.ts#L14-L23]]. The password is hashed with `Bun.password.hash` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/passwords.ts#L7]]; the commit gives no reason for that choice.
- The ticket SHP-4 describes the epic as "Making an account, signing in, leaving again."; no ticket gives the reasons for the 10-character minimum or the email format rule.

## What is not known

- Why the password minimum is 10 characters, and why the name and email address have no maximum length here, is not recorded; the product owner may know.
- Whether the absence of a confirmation email is intended is not stated anywhere; no code sends one (AC-ACC-NEW-001 and Not part of this of the feature page).