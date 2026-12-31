---
inclusion: manual
kind: system-design
scope: feature
feature: receiving-a-returned-parcel-at-the-desk
---

# Receiving a returned parcel at the desk design

This document designs the feature Receiving a returned parcel at the desk. It covers the desk page of one order and the action **The parcel is here**, which marks an announced return as arrived.

## Overview

The desk page #[[file:apps/desk/src/pages/order.ts#L8-L18]] asks the Orders service for one order with its returns and prints the order number, stored status word, email, total, address, items, history, returns and damage pictures. For each return whose status is `announced` it prints the form with the button **The parcel is here** #[[file:apps/desk/src/pages/order.ts#L16]]. The form posts the return number to the desk; `parcelIsHere` asks the Orders service to mark the return arrived #[[file:apps/desk/src/pages/order.ts#L20-L23]]. The Orders service changes the return to `arrived` and sends the event `return.arrived` #[[file:services/orders/src/returns.ts#L59-L67]]; Payments refunds the money and Stock puts saleable pieces back, and their rules stand in Getting a refund and Stock in the hall. The design meets REQ-HELP-RET-001 (criteria 1 to 19), REQ-HELP-RET-002 (criteria 1 to 13) and the rules REQ-HELP-RET-003 and REQ-HELP-RET-004.

## Architecture

```mermaid
flowchart LR
  Browser[Desk browser] -->|GET /orders/:id| Page[desk order page]
  Browser -->|POST /returns/:id| Arrived[parcelIsHere]
  Page -->|GET /orders/:id| Orders[Orders service]
  Arrived -->|POST /returns/:id/arrived| Orders
  Orders --> ReturnsTable[(returns table)]
  Orders -->|event return.arrived| Queue[Queue]
  Queue --> Payments[Payments: refund]
  Queue --> Stock[Stock: pieces back]
  Payments -->|event return.refunded| Orders
  Payments -->|event return.refunded| Accounts[Messages: email]
```

Page is `deskOrder` #[[file:apps/desk/src/pages/order.ts#L8-L18]]; Arrived is `parcelIsHere` #[[file:apps/desk/src/pages/order.ts#L20-L23]]; Orders is the Orders service #[[file:services/orders/src/routes.ts#L45-L65]]; ReturnsTable is the table `returns` #[[file:db/001-tables.sql#L7]]; Queue is the shop's queue #[[file:packages/common/src/queue.ts]]; Payments is `listenToRefundReasons` #[[file:services/payments/src/refunds.ts#L5-L12]]; Stock is the `return.arrived` listener #[[file:services/catalogue/src/stock-question.ts#L14-L20]]; Accounts is the `return.refunded` listener #[[file:services/accounts/src/messages/on-events.ts#L11]]. The two listeners after the queue belong to Getting a refund, Stock in the hall and Emails about orders; this design names only what they receive.

## Components and Interfaces

- **Desk page of an order** `GET /orders/:id` #[[file:apps/desk/src/routes.ts#L35]] and #[[file:apps/desk/src/pages/order.ts#L8-L18]]. It asks Orders with the colleague header (line 9), sets the page title `Order <id>` (line 10), prints the order status word, email and total (line 11), the address (line 12), each line as quantity, name and price each (line 13), the history with time, status word and bracketed reason (line 14), and each return with heading, items, damage word, amount, status word and picture (lines 15 to 16). The button form exists only while the return status is `announced`, with a hidden field `order` holding the order number (line 16). The page ends with the link **Messages to this customer** (line 17).
- **Desk arrival action** `POST /returns/:id` #[[file:apps/desk/src/routes.ts#L36]] and `parcelIsHere` #[[file:apps/desk/src/pages/order.ts#L20-L23]]. It sends `POST /returns/<id>/arrived` with an empty body and the colleague header (line 21), then redirects with status 303 to `/orders/<order from the form>` with the message "The money goes back to the customer." (line 22).
- **Orders routes** #[[file:services/orders/src/routes.ts#L45-L65]]. `GET /orders/:id` answers the order plus `returns: returns.all({ orderId: order.id })` (lines 45 to 47). `POST /returns/:id/arrived` checks `onlyColleagues(request)` and calls `returnArrived(returns, queue, id)` (lines 62 to 65).
- **Who may read the order** `orderFor` #[[file:services/orders/src/who-asks.ts#L10-L14]]. It throws `notFound('order')` when the record is missing, and also when the request has a customer identity or no colleague header and the order belongs to another customer. A colleague header without a customer identity passes for every order. `onlyColleagues` #[[file:services/orders/src/who-asks.ts#L22-L25]] throws `notFound('page')` without a colleague header.
- **Marking arrived** `returnArrived` #[[file:services/orders/src/returns.ts#L59-L67]]. It changes the return in one `returns.change` while nobody else can change the record: if its status is `announced` it becomes `arrived` and `isNew` is true; otherwise it stays as it is (lines 61 to 64). Only when `isNew` is true it sends the queue event `return.arrived` with return number, order number, amount, lines, damage flag and email (line 65). An unknown return number makes `need(..., 'return')` throw `notFound('return')`.
- **Listeners of the events.** The event `return.arrived` is declared with its fields in #[[file:packages/common/src/events.ts#L25]] and its listeners are `payments` and `stock` #[[file:packages/common/src/events.ts#L43]]. Payments refunds to the card and sends `return.refunded` #[[file:services/payments/src/refunds.ts#L5-L12]]; Stock adds pieces of undamaged non-plant goods #[[file:services/catalogue/src/stock-question.ts#L14-L20]]; Accounts writes the email and Orders marks the return `refunded` #[[file:services/accounts/src/messages/on-events.ts#L11]] #[[file:services/orders/src/returns.ts#L69-L71]]. Their rules stand on their own pages.
- **Router and refusals.** A `Refused` becomes the page "That did not work" with its message and status #[[file:apps/desk/src/routes.ts#L28-L31]]; `notFound` is status 404 with `We do not know <what>.` #[[file:packages/common/src/refused.ts#L8]]; `neighbour` waits 10 seconds #[[file:packages/common/src/neighbour.ts#L8-L18]].

## Data Models

| Record | Fields | Table |
| --- | --- | --- |
| `Order` #[[file:services/orders/src/order.ts#L21-L41]] | `id`; `email`; `status` (line 8); `total: Cents`; `address: { name, street, postcode, town }`; `lines: OrderLine[]`; `history: Array<{ at: string; status: Status; why: string \| null }>` | `orders` #[[file:db/001-tables.sql#L6]] |
| `Return` #[[file:services/orders/src/returns.ts#L13-L25]] | `id: string` (`R-` and eight characters); `orderId: string`; `customerId: string`; `email: string`; `madeAt: string`; `status: 'announced' \| 'arrived' \| 'refunded'`; `isDamaged: boolean`; `picture: string \| null` (data address); `lines: OrderLine[]`; `amount: Cents` | `returns` #[[file:db/001-tables.sql#L7]], indexed on its JSON values #[[file:db/002-indexes.sql#L2]] |

A return is created as `announced` with its amount worked out then by `refundFor(order, lines)` #[[file:services/orders/src/returns.ts#L53]]; the desk prints that stored `amount` and calculates nothing (REQ-HELP-RET-004). Its lifecycle is `announced` to `arrived` through this feature, then `arrived` to `refunded` when Payments sends `return.refunded` #[[file:services/orders/src/returns.ts#L69-L71]].

### What else changes this data

The code graph was asked for the callers of the table `returns`; it names only the table definition in #[[file:db/001-tables.sql#L7]], the index in #[[file:db/002-indexes.sql#L2]] and the `returns` property of the service dependency objects, not the readers or writers, because the code reaches the table by its name through `table('returns')`. Read from the code, the `returns` table has three writers, all in #[[file:services/orders/src/returns.ts]]:

- `announceReturn` puts a new record with status `announced` (lines 42 to 56); the customer's side and its limits stand in Returns and refunds.
- `returnArrived` changes a record from `announced` to `arrived` and sends the event (lines 59 to 67); this is the writer of this feature, reached through the Orders route and called by the reader of `orders` only through `POST /returns/:id/arrived`.
- `listenToRefunds` changes a record to `refunded` when it receives `return.refunded` (lines 69 to 71); that rule belongs to Getting a refund.

The `orders` table is read by this page through `GET /orders/:id` and is written by the order features (Placing and paying for orders, Following and changing orders, Orders being checked and confirmed, Shipping an order); its writers are listed in Looking up an order at the desk design.

## Error Handling

- **Unknown order:** `orderFor` throws `notFound('order')`, which the desk shows as the page "That did not work" with "We do not know this order." and status 404 #[[file:services/orders/src/who-asks.ts#L11]] #[[file:apps/desk/src/routes.ts#L30]] (AC-HELP-RET-001.17).
- **Request without a customer identity or a colleague header:** `orderFor` throws `notFound('order')`, status 404 #[[file:services/orders/src/who-asks.ts#L10-L13]] (AC-HELP-RET-001.18).
- **Unknown return:** `need(..., 'return')` throws `notFound('return')`, shown as "That did not work" with "We do not know this return." and status 404 #[[file:services/orders/src/returns.ts#L61-L64]] #[[file:apps/desk/src/routes.ts#L30]] (AC-HELP-RET-002.11).
- **Arrival request without a colleague header:** `onlyColleagues` throws `notFound('page')`, status 404 with "We do not know this page." #[[file:services/orders/src/who-asks.ts#L22-L25]] (AC-HELP-RET-002.12).
- **Button pressed twice or by two colleagues at once:** the change runs under `select ... for update` in one transaction #[[file:packages/common/src/postgres-table.ts#L16-L21]]; only a record whose status is `announced` becomes `arrived` and sends the event #[[file:services/orders/src/returns.ts#L61-L65]] (AC-HELP-RET-002.8, AC-HELP-RET-002.9, AC-HELP-RET-002.10). The desk still redirects with the same message on a second press #[[file:apps/desk/src/pages/order.ts#L22]].
- **Orders service away or slower than 10 seconds:** the refusal with status 503 and the sentence naming orders is shown by the desk on "That did not work" for both the read and the arrival #[[file:packages/common/src/neighbour.ts#L8-L18]] #[[file:apps/desk/src/routes.ts#L30]] (AC-HELP-RET-001.19, AC-HELP-RET-002.13).
- **No further refund on a repeated arrival:** the `return.arrived` event leaves once per record; Payments, Stock and Accounts work only from that event, so a repeated press sends no second refund or email #[[file:services/orders/src/returns.ts#L60-L65]].

## Testing Strategy

- #[[file:test/returns.test.ts#L18-L30]] proves that marking an announced return arrived pays the money back through the queue, makes the return `refunded` and puts the piece back in stock (AC-HELP-RET-002.4, AC-HELP-RET-002.5, AC-HELP-RET-002.6). The test calls the Orders route directly, not the desk form.
- #[[file:test/returns.test.ts#L48-L56]] proves a damaged return is not added to stock and the customer receives the refund email (through the listeners of AC-HELP-RET-002.6).
- #[[file:test/pages.test.ts#L77]] proves that the desk page of an order shows the picture of the damage with its alternative text (AC-HELP-RET-001.13).
- No automatic test covers the button form, its hidden field, the desk redirect and message, a second arrival, two arrivals at once, an unknown return, or the 404 without a colleague header. These were read from the code only and have to be checked by hand or given a test.

## Decisions and Known Gaps

- The desk shows the stored status words of orders and returns while the shop shows sentences. Both differences are flagged on the feature page (AC-HELP-RET-001.2 and AC-HELP-RET-001.11).
- A colleague may open the page of every order, whatever customer placed it, because the desk helps any customer on the phone; `orderFor` lets a colleague header pass without checking the customer #[[file:services/orders/src/who-asks.ts#L10-L13]].
- The arrival event carries the lines, amount, damage flag and email; the desk does not recalculate anything, and the listeners work from the stored return #[[file:services/orders/src/returns.ts#L65]].
- The desk page shows returns in the order `returns.all` gives, oldest first #[[file:packages/common/src/table.ts#L8]] (REQ-HELP-RET-003), and does not page them.
- The picture of the damage is shown as a data address in an image 320 pixels wide #[[file:apps/desk/src/pages/order.ts#L15]].