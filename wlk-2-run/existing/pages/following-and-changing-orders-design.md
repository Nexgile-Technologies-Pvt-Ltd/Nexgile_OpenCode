---
inclusion: manual
kind: system-design
scope: feature
feature: following-and-changing-orders
---

# Following and changing orders design

This is the design of the feature Following and changing orders. The feature has no code of its own: it is the umbrella over Viewing my orders, Cancelling an order and Changing the delivery address, whose designs hold the modules they own. This design records the shared pieces on which its two requirements rest: the page of an order in the shop, the routes of the orders service and the check of who is asking.

## Overview

The feature meets AC-TRACK-001.1 to AC-TRACK-001.7 (the actions the page of an order offers in each state) and AC-TRACK-002.1 to AC-TRACK-002.7 (only the owner sees and changes an order, while a colleague at the desk may look it up). It does not add a database table, a route or a job. The page of an order is the shop page #[[file:apps/shop-web/src/pages/order.ts]]; the orders service answers it through #[[file:services/orders/src/routes.ts]]; #[[file:services/orders/src/who-asks.ts]] decides who may see or change an order. The behaviour of each action (cancelling, changing the address, paying again, sending something back) stands in the design of the feature that owns it.

## Architecture

The customer browser calls the shop application; the shop application calls the orders service; the orders service keeps orders and returns in PostgreSQL; the desk application also calls the orders service, with the colleague reference instead of the customer reference.

```mermaid
flowchart LR
  B["Customer browser"] --> S["Shop: page of an order"]
  D["Desk"] --> O
  S -->|"GET /orders, GET /orders/:id, POST cancel, PUT address"| O["Orders service"]
  O --> P[("PostgreSQL: orders, returns")]
  O --> Q["Queue"]
```

The boxes are the customer browser, the shop page of an order, the desk application, the orders service, the PostgreSQL tables orders and returns, and the Queue. The shop application identifies the visitor by the session cookie through the accounts service in #[[file:apps/shop-web/src/visitor.ts]] and sends the customer id as the header x-customer-id. The desk sends the header x-colleague (see the customer service desk pages). The shop sends the forms of the page of an order to #[[file:apps/shop-web/src/routes.ts]]; the page itself is rendered by #[[file:apps/shop-web/src/pages/order.ts]] on the layout of #[[file:apps/shop-web/src/show.ts]].

## Components and Interfaces

- **Page of an order** — #[[file:apps/shop-web/src/pages/order.ts]], function `whatCanBeDone` (lines 20-32) chooses the forms shown for the order's status; `orderPage` (lines 34-46) loads `GET /orders/:id` with the customer header and renders the state, lines, sums, address, history, returns and the forms. It meets AC-TRACK-001.1 to AC-TRACK-001.7.
- **Shop routes** — #[[file:apps/shop-web/src/routes.ts]] lines 44-49 connect `/orders`, `/orders/:id`, `/orders/:id/cancel`, `/orders/:id/address`, `/orders/:id/pay` and `/orders/:id/return`. A refused form goes back through `backWith` (lines 17-20); a refused GET shows the page "Not found" for status 404 and "That did not work" otherwise (line 32). It meets AC-TRACK-002.4.
- **Orders service routes** — #[[file:services/orders/src/routes.ts]]: `GET /orders` (lines 38-44, customer id or colleague with an email address), `GET /orders/:id` (lines 45-48, returns the order and its returns), `POST /orders/:id/cancel` (lines 49-52) and `PUT /orders/:id/address` (lines 53-56). It meets AC-TRACK-002.3, AC-TRACK-002.5, AC-TRACK-002.6 and AC-TRACK-002.7.
- **Who asks** — #[[file:services/orders/src/who-asks.ts]]: `customerOf` reads x-customer-id (line 6), `colleagueOf` reads x-colleague (line 7); `orderFor` (lines 10-14) answers 404 "We do not know this order." when the order does not exist or belongs to another customer; a colleague without a customer header passes; `ownOrder` (lines 17-20) requires a customer id and then calls `orderFor`; `onlyColleagues` (lines 22-26) refuses a request with no colleague header with 404 "We do not know this page.". It meets AC-TRACK-002.3, AC-TRACK-002.5 and AC-TRACK-002.6.
- **Order record** — #[[file:services/orders/src/order.ts]]: the `Status` type (line 8), the `Order` interface (lines 21-41) and `moved` (lines 43-45), which appends a history entry with the time as an ISO string, the new status and an optional reason. It meets the action rules of REQ-TRACK-001 as shown on the page.
- **Refusal** — #[[file:packages/common/src/refused.ts]]: `Refused` carries a code, a message and a status that is 409 unless given; `notFound` is 404 "We do not know this <thing>." (line 8). It meets AC-TRACK-002.3.

The contract of the four routes of this area:

| Method and path | Who may call | Answer |
| --- | --- | --- |
| `GET /orders?page=N` | Customer (own orders) or colleague with `email` | `{ orders, page, pages }` |
| `GET /orders/:id` | Customer who owns it or colleague | The order with `returns` |
| `POST /orders/:id/cancel` | Customer who owns it only | The changed order |
| `PUT /orders/:id/address` | Customer who owns it only | The changed order |

## Data Models

The order record is the `Order` interface of #[[file:services/orders/src/order.ts]] (lines 21-41): `id` (the order number), `customerId`, `email`, `placedAt` (ISO time in UTC), `graceUntil`, `status`, `lines` (with `productId`, `name`, `category`, `quantity`, `price`), `goods`, `voucher` (`{ code, worth }` or null), `delivery`, `total` (whole cents), `address` (`name`, `street`, `postcode`, `town`), `cardId`, `waitsUntil`, `shippedAt` and `history` (entries of `at`, `status` and `why`). The statuses are `submitted`, `checking`, `confirmed`, `refused`, `paid`, `shipped` and `cancelled` (line 8); the shop shows them with the words of the mapping in #[[file:apps/shop-web/src/pages/order.ts]] lines 12-15. A `Return` (shown on the order page) carries `id`, `orderId`, `status` (`announced`, `arrived`, `refunded`), `amount` and its lines.

The records live in the JSON document tables `orders` and `returns` of #[[file:db/001-tables.sql]] (lines 6-7), each with an id column and a jsonb data column.

### What else changes this data

The code graph of this repository has no nodes for the tables: calling it with the names `orders` and `returns` returned only the type definitions and the route dependencies, not the programs that read or write them. The list below was therefore looked for by searching the code for the table names.

- **orders**: written when an order is placed by #[[file:services/orders/src/place-order.ts]] (line 46); changed by #[[file:services/orders/src/cancel-order.ts]] (lines 12-16), #[[file:services/orders/src/change-address.ts]] (lines 9-13), #[[file:services/orders/src/payment-answer.ts]] (lines 12-17), #[[file:services/orders/src/stock-answer.ts]] (lines 10-16), #[[file:services/orders/src/ship-order.ts]] (lines 11-17) and #[[file:services/orders/src/worker.ts]] (lines 14-17). #[[file:tools/seed.ts]] (line 37) writes sample orders into an empty database. Read by #[[file:services/orders/src/who-asks.ts]] (line 11) and #[[file:services/orders/src/order-list.ts]] (line 14).
- **returns**: written by #[[file:services/orders/src/returns.ts]] (lines 54, 61 and 70); read by #[[file:services/orders/src/routes.ts]] (line 47) and #[[file:services/orders/src/returns.ts]] (line 44). The rules of returns are on the Returns and refunds pages.
- None of these writers changes who may see or change an order: the check of #[[file:services/orders/src/who-asks.ts]] stands in front of the routes, and the queue workers change orders only for events of the shop itself.

## Error Handling

| Condition | What the person sees | Where | Criterion |
| --- | --- | --- | --- |
| Not signed in on My orders or an order page | 303 to the sign-in page with the message "Please sign in first." and the way back | #[[file:apps/shop-web/src/visitor.ts]] line 40 | AC-TRACK-002.1, AC-TRACK-002.2 |
| Order of another customer or unknown order | The order service answers 404 "We do not know this order."; the shop shows the page "Not found" with that message and the link "To the first page" | #[[file:services/orders/src/who-asks.ts]] lines 10-14; #[[file:apps/shop-web/src/routes.ts]] line 32 | AC-TRACK-002.3, AC-TRACK-002.4 |
| Cancel or address request for another customer's order | 404 "We do not know this order.", nothing changed | #[[file:services/orders/src/who-asks.ts]] lines 17-20 | AC-TRACK-002.5 |
| Cancel or address request without a customer id (the desk) | 404 "We do not know this order.", nothing changed | #[[file:services/orders/src/who-asks.ts]] lines 17-20 | AC-TRACK-002.6 |
| Orders service does not answer within 10 seconds | 503 "A part of the shop (orders) does not answer at the moment. Please try again in a minute."; a form goes back to its page with that message | #[[file:packages/common/src/neighbour.ts]] lines 17-18 | AC-TRACK-002.1, AC-TRACK-002.2 |

The status codes and messages of the individual actions (already_paid, label_printed, no_plants_to_islands, wrong_input) stand in the designs of Cancelling an order and Changing the delivery address.

## Testing Strategy

The repository has tests for the rules of this feature; none was run while writing this design.

- #[[file:test/order.test.ts]] test "somebody else sees the order as if it did not exist" (lines 49-56) checks that another customer and the desk are refused for an order page and a cancellation (AC-TRACK-002.3, AC-TRACK-002.5, AC-TRACK-002.6).
- #[[file:test/pages.test.ts]] test "whose session ended comes back to the order, not to its form" (lines 82-86) checks that a person who is not signed in is sent to sign in with the order page as the way back (AC-TRACK-002.2); test "the desk sees the picture of the damage, and every order of a customer" (lines 55-79) checks that a colleague at the desk opens any order (AC-TRACK-002.7).

## Decisions

- An order of somebody else is answered as if it did not exist. Reason: ticket SHP-29, comment of 2 July 2025, after a customer changed one digit and saw another customer's address; the check is in #[[file:services/orders/src/who-asks.ts]] lines 9-14.
- Only the customer cancels an order or changes its address; the desk helps on the phone and may only look it up. Reason: the handbook on the desk and the comment above `ownOrder` in #[[file:services/orders/src/who-asks.ts]] lines 16-20.
- A colleague at the desk may open the page of any order; the order service gives it with its returns. Reason: the desk's task of answering the phone, as the handbook on the desk describes; the condition is in #[[file:services/orders/src/who-asks.ts]] line 12.
- The shop shows the state words in English, while the desk shows the stored status word (submitted, checking, ...). Ticket SHP-38 (open) asks to make the two the same; the behaviour is today as the code does it.
- The action forms appear on the page of the order in the same page as its state. Reason not known beyond the shape of #[[file:apps/shop-web/src/pages/order.ts]] lines 20-32.