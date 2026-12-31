---
inclusion: manual
kind: system-design
scope: feature
feature: looking-up-an-order-at-the-desk
---

# Looking up an order at the desk design

This document designs the feature Looking up an order at the desk. It covers the page **Find an order**, the order-number redirect and the paged list of a customer's orders.

## Overview

The first page of the desk #[[file:apps/desk/src/pages/find.ts]] reads one value from the query parameter `find` and trims it. A value matching `^QF-\d{4}-\d{6}$` in any case is sent straight to the order page with the number in capitals #[[file:apps/desk/src/pages/find.ts#L10]]. Every other non-empty value is sent to the Orders service as an email address in small letters, with a page number #[[file:apps/desk/src/pages/find.ts#L12]]. The Orders service lists the orders of that address newest first, ten on a page #[[file:services/orders/src/order-list.ts#L13-L18]]; the desk prints each as a row and adds the links Newer, Older and Messages to this customer #[[file:apps/desk/src/pages/find.ts#L18]]. The design meets REQ-HELP-LOOK-001 (criteria 1 to 19) and the rules REQ-HELP-LOOK-002 and REQ-HELP-LOOK-003.

## Architecture

```mermaid
flowchart LR
  Browser[Browser] -->|GET / find| Find[find.ts]
  Find -->|order number| OrderPage[Order page]
  Find -->|email address| Orders[Orders: GET /orders]
  Orders --> List[ordersOf]
  List --> OrdersTable[(orders table)]
  Find -->|link| Messages[Messages page]
```

The box Browser is the colleague's browser; Find is #[[file:apps/desk/src/pages/find.ts]], reached through `GET /` #[[file:apps/desk/src/routes.ts#L34]]; OrderPage is the order page of Receiving a returned parcel at the desk #[[file:apps/desk/src/pages/order.ts]]; Orders is the route `GET /orders` of the Orders service #[[file:services/orders/src/routes.ts#L38-L44]]; List is `ordersOf` #[[file:services/orders/src/order-list.ts#L13-L18]]; OrdersTable is the table `orders` #[[file:db/001-tables.sql#L6]]; Messages is the messages page of Reading messages sent to customers #[[file:apps/desk/src/pages/messages.ts]].

## Components and Interfaces

- **Page Find an order** #[[file:apps/desk/src/pages/find.ts#L8-L18]]. It trims `find` (line 9), redirects an order number (line 10), asks the Orders service for an email address (line 12) with `page` from the query or 1, and builds the paging links with `other(to, name)` (line 14). The form has one field named `find` with the label "Order number or email" and the button Find (line 16). When a value was entered and the list is empty it prints `Nothing found for "<value>".` (line 17). With orders it prints a table: a link with the order number to `/orders/<id>`, the first ten characters of `placedAt`, the status word, and the total through `shown`; below it the links Newer and Older and the link `Messages to this customer` to `/messages?to=<value>` (line 18). The values are escaped by #[[file:packages/pages/src/html.ts#L13-L15]] and placed in the desk shell of Customer service desk design (#[[file:apps/desk/src/routes.ts]], #[[file:packages/pages/src/layout.ts#L28-L35]]).
- **Orders list route** `GET /orders` #[[file:services/orders/src/routes.ts#L38-L44]]. When the request carries `x-customer-id`, the route returns the orders of that customer. Otherwise it calls `onlyColleagues(request)` and returns the orders of the email address in the query `email`, with `page` (lines 42 to 43). The desk sends only `x-colleague` #[[file:apps/desk/src/routes.ts#L27]], so its requests take the colleague branch.
- **Colleague check** `onlyColleagues` #[[file:services/orders/src/who-asks.ts#L22-L25]]: without a colleague header it throws `notFound('page')`, which is status 404 and the message "We do not know this page." #[[file:packages/common/src/refused.ts#L8]].
- **Order list and paging** `ordersOf` #[[file:services/orders/src/order-list.ts#L13-L18]]. It reads all orders with the given field (`customerId` or `email`), sorts them by `placedAt` newest first (line 14), computes `pages` at least 1 (line 15), clamps the requested page to 1 through `pages` (line 16) and cuts `ORDERS_ON_A_PAGE = 10` rows (lines 4 and 17). The answer is `{ orders, page, pages }` (`OrderPage`, lines 6 to 10).
- **Money and status.** Amounts are formatted by `shown` in #[[file:packages/common/src/money.ts#L7]]. The status shown is `o.status`, one of the words of `Status` #[[file:services/orders/src/order.ts#L8]].
- **Asking Orders** `neighbour` waits at most 10 seconds and turns a missing answer into a 503 refusal #[[file:packages/common/src/neighbour.ts#L8-L18]].

## Data Models

The page reads one record type:

| Record | Fields used | Table |
| --- | --- | --- |
| `Order` #[[file:services/orders/src/order.ts#L21-L41]] | `id: string`; `email: string`; `placedAt: string` (ISO time in UTC); `status: Status` (line 8); `total: Cents` | `orders`, document with an id in PostgreSQL #[[file:db/001-tables.sql#L6]], indexed on its JSON values #[[file:db/002-indexes.sql#L1]] |
| `OrderPage` #[[file:services/orders/src/order-list.ts#L6-L10]] | `orders: Order[]`; `page: number`; `pages: number` | computed, not stored |

### What else changes this data

The code graph was asked for the callers of the table `orders`; it names only the table definition in #[[file:db/001-tables.sql#L6]], the index in #[[file:db/002-indexes.sql#L1]] and the `orders` properties of the service dependency objects, not the readers or writers, because the code reaches the table by its name through `table('orders')`. Read from the code, the `orders` table is written only by the Orders service: when an order is placed #[[file:services/orders/src/place-order.ts]], cancelled or given another address, when the worker moves it through its states, and when it is shipped. Those rules stand in Placing and paying for orders, Orders being checked and confirmed, Following and changing orders and Shipping an order. The desk reads the table only through the HTTP route `GET /orders`; it writes nothing.

An order's `email` is the email address of the customer account. Accounts keeps email addresses trimmed and in small letters #[[file:services/accounts/src/account.ts#L34]], which is why the desk can lower-case the value entered and still match the stored address.

## Error Handling

- **Order number:** a value matching the order-number form in any case is redirected to the order page with the number in capitals; an unknown order number is answered there with status 404, as Receiving a returned parcel at the desk says (AC-HELP-LOOK-001.3).
- **No orders:** when a value was entered and the list is empty, the page prints `Nothing found for "<value>".` #[[file:apps/desk/src/pages/find.ts#L17]] (AC-HELP-LOOK-001.15).
- **Empty value:** an empty or blank value shows the form alone; the page does not ask Orders and prints no "Nothing found" sentence #[[file:apps/desk/src/pages/find.ts#L9-L13]] #[[file:apps/desk/src/pages/find.ts#L17]] (AC-HELP-LOOK-001.16).
- **Page out of range:** a missing or non-numeric `page` becomes 1 in the desk #[[file:apps/desk/src/pages/find.ts#L12]]; `ordersOf` truncates the number and clamps it to the first or last page #[[file:services/orders/src/order-list.ts#L15-L17]] (AC-HELP-LOOK-001.14).
- **Orders service away or slower than 10 seconds:** the refusal with status 503 and the sentence naming orders is shown on the page "That did not work" #[[file:packages/common/src/neighbour.ts#L18]] #[[file:apps/desk/src/routes.ts#L30]] (AC-HELP-LOOK-001.18).
- **Request without a colleague header to Orders:** `onlyColleagues` answers status 404 with "We do not know this page." #[[file:services/orders/src/who-asks.ts#L22-L25]] (AC-HELP-LOOK-001.19).

## Testing Strategy

- #[[file:test/pages.test.ts#L49]] proves that a lower-case order number leads to the order page (AC-HELP-LOOK-001.3).
- #[[file:test/pages.test.ts#L50]] proves that an email address finds the order in the list (AC-HELP-LOOK-001.4, AC-HELP-LOOK-001.7).
- #[[file:test/pages.test.ts#L78-L79]] proves that with eleven orders the first page omits the oldest and the second page shows it (AC-HELP-LOOK-001.5, AC-HELP-LOOK-001.6, AC-HELP-LOOK-001.11, AC-HELP-LOOK-001.12).
- No automatic test covers the empty value, the sentence "Nothing found", the paging of an out-of-range page, the time display, the status word, the timeout or the 404 without a colleague header. These were read from the code only and have to be checked by hand or given a test.

## Decisions and Known Gaps

- Only the exact order-number form is treated as a number; every other value, including a mistyped order number, is searched as an email address and usually finds nothing (AC-HELP-LOOK-001.15) #[[file:apps/desk/src/pages/find.ts#L10-L12]].
- The search matches the whole email address in small letters and nothing else; it does not search a part of an address or a customer's name #[[file:services/orders/src/order-list.ts#L14]] (REQ-HELP-LOOK-003).
- The desk shows the stored status words (`submitted`, `checking`, `paid` and so on) while the shop's list shows sentences. The difference is flagged on the feature page (AC-HELP-LOOK-001.10) and recorded from #[[file:apps/shop-web/src/pages/order.ts#L12-L15]].
- The page renders at most ten orders and has no other limit on the number of pages; every page has links back to the first and last only through Newer and Older.