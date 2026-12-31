---
inclusion: manual
kind: system-design
scope: feature
feature: deleting-an-account
---

# Deleting an account design

This is the design of the feature Deleting an account.

## Overview

This module lets a signed-in customer delete their account with their password when no order is unfinished. It checks every page of the customer's orders through the orders service, ends all sessions and removes the account and email-address records; the orders stay untouched in the orders service. It meets REQ-ACC-DEL-001 and REQ-ACC-DEL-002. Signing in, resetting a password and the order pages are separate designs. The main files are #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L8-L22]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L45-L48]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L32-L45]].

## Architecture

```mermaid
flowchart LR
  Browser[Customer browser] --> Shop[Shop web app]
  Shop -->|POST /me/delete with x-session| Accounts[Accounts service]
  Accounts --> Delete[deleteAccount]
  Delete --> Tables[(accounts, emails, sessions)]
  Delete -->|GET /orders?page=N with x-customer-id| Orders[Orders service]
  Orders --> OrdersTable[(orders)]
```

The boxes are the customer browser; the shop web app with the My account delete form and handler #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L54-L55]]; the accounts service #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/main.ts#L16]]; `deleteAccount` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L11-L22]]; the accounts, emails and sessions tables #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L12-L14]]; the orders service `GET /orders` handler #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L38-L43]]; and the orders table, read only through `ordersOf` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order-list.ts#L13-L17]].

## Components and Interfaces

- **My account delete section**: shows the heading "Delete my account", the warning text, the required Password field and the button "Delete my account" (AC-ACC-DEL-001.1) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L32-L33]].
- **Shop delete handler** (`removeAccount`): without a session it redirects to Sign in with `/account` as `back`; otherwise it posts `{password}` to `POST /me/delete` with `x-session`, then redirects to `/` with "Your account is deleted." and an empty session cookie (AC-ACC-DEL-001.2, AC-ACC-DEL-001.10) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L41-L45]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L40]].
- **Accounts route** `POST /me/delete`: resolves the session through `signedIn`, calls `deleteAccount`, and returns `{deleted: true}` (AC-ACC-DEL-001.15) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L24-L28]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L45-L48]].
- **`deleteAccount(tables, sessions, orders, accountId, password)`**: looks up the account, verifies the password, loops over every orders page with `GET /orders?page=N` and `x-customer-id: accountId`, refuses if any order status is in `OPEN`, then ends sessions, removes the account and removes the email record (AC-ACC-DEL-001.3 to AC-ACC-DEL-001.9, AC-ACC-DEL-001.11, AC-ACC-DEL-001.12, REQ-ACC-DEL-002) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L8-L22]].
- **Orders list interface**: `GET /orders` with `x-customer-id` calls `ordersOf(orders, {customerId}, page)`, returning `{orders, page, pages}` with `ORDERS_ON_A_PAGE = 10` (AC-ACC-DEL-001.4) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L38-L43]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order-list.ts#L4-L17]].
- **Neighbour call**: the accounts service holds `orders: neighbour('orders', setting('ORDERS_URL'))`, which waits at most 10 seconds and turns a failure into a 503 refusal whose message names `orders` (AC-ACC-DEL-001.14) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/main.ts#L16]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L8-L18]].

## Data Models

- **Open order statuses**: `OPEN = ['submitted', 'checking', 'confirmed', 'refused', 'paid']` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L8]]. The order page shows them as "We have your order", "We look whether everything is there", "Your card is being charged", "Your card was refused" and "Paid, we pack your parcel"; "On its way" is `shipped` and "Cancelled" is `cancelled` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L12-L14]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L8]].
- **Deleted records**: the `accounts` row and the `emails` row for the account's email address are removed, and every `sessions` row with the account id is removed #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L19-L21]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L26-L28]].
- **Orders stay**: orders are only read, never written or removed here; an order still has `customerId`, `email` and `address` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L10]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L24-L25]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L35]]. Because registration gives a new account a new `newId()` and order lists are filtered by `customerId`, a new account with the old email address does not see the old orders (AC-ACC-DEL-001.13) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/register.ts#L20]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L41]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order-list.ts#L13-L14]].
- **Reset links are not deleted**: `deleteAccount` removes sessions, the account and the email record only; rows in `reset_links` stay until used or expired, which leads to AC-ACC-PWD-002.13 of Resetting a forgotten password #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L19-L21]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L15]].

## Error Handling

- **Wrong or empty password**: the password check throws `wrong_password` with status 401 and "The password is not right." before the orders loop, so nothing changes (AC-ACC-DEL-001.3, REQ-ACC-DEL-002) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L13-L15]].
- **Unfinished order**: after reading a page, any status in `OPEN` throws `open_orders` with default status 409 and "You have an order that is not finished. The account can be deleted when it has left our hall."; the loop stops, so not every page is read after a blocking order (AC-ACC-DEL-001.5) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L8]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L16]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/refused.ts#L2-L4]].
- **Only cancelled or shipped orders**: `shipped` and `cancelled` are outside `OPEN`, so deletion proceeds (AC-ACC-DEL-001.6) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L8]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L16]]. The routine never reads `returns`; an announced or arrived return does not stop deletion (AC-ACC-DEL-001.7), which is open on the feature page as a flag #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/returns.ts#L19]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L14-L18]].
- **Orders service quiet**: the `orders` neighbour aborts after 10 seconds and throws `no_answer` with status 503 and "A part of the shop (orders) does not answer at the moment. Please try again in a minute."; because all three writes come after the loop, the account, sessions and email record stay unchanged (AC-ACC-DEL-001.14) #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L8-L18]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L14-L21]].
- **Account missing or session missing**: `signedIn` gives 404 "We do not know this session." for a missing session; `need(await tables.accounts.get(accountId), 'account')` gives 404 "We do not know this account." when the session resolves to an account that no longer exists (AC-ACC-DEL-001.15) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L24-L26]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L12]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/refused.ts#L8]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/refused.ts#L12-L14]].
- **Shop side**: a refusal returns to My account with the message on top; a missing sessions, accounts or email record is not possible before the first write except by another request at the same moment; the three writes (`endSessions`, `accounts.remove`, `emails.remove`) are not in one transaction, so a failure between them leaves part of the deletion done and the request answers 500 from the router #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L16-L34]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L19-L21]].

## Testing Strategy

- `test/accounts.test.ts` checks that a wrong password gives `wrong_password`, a correct password deletes the account, the old session token then gives `not_found`, and the same email address can make a new account #[[file:quillfern-dev18-jdkql/quillfern-shop//test/accounts.test.ts#L55-L62]].
- No automated test covers an unfinished order, a shipped order with a return, an orders service that does not answer, or a new account viewing old orders; check those by hand. Tests were not run for this document.

## Decisions

- Account deletion came in commit 1604cac (2026-01-20, "Customers delete their account (SHP-34)") #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L11-L22]].
- Ticket SHP-34 says "With the password, and not while an order is open." and its comment gives the reason for keeping orders: "The orders have to stay for the tax office." #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L8-L21]].
- The exact list of five blocking statuses follows the order statuses before a parcel leaves the hall #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L8]]; why these five and no others is not recorded.

## What is not known

- Whether deletion should be refused while a return is open is a flag on the feature page; the product owner and the team decide.
- Whether past orders should keep the delivery name and address after deletion is a flag on the feature page; the product owner and the team decide.
- Whether the separate writes without a transaction are intended is not stated #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L19-L21]].
- Whether reset links should be removed when an account is deleted is not stated; they stay stored and lead to the open question on the resetting feature #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L19-L21]].