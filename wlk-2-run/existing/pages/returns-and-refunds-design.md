---
inclusion: manual
kind: system-design
scope: feature
feature: returns-and-refunds
---

# Returns and refunds design

This is the design of the feature page Returns and refunds.

## Overview

The feature is the shared record of a return and the flow around it. A return belongs to one order, is stored by the Orders service in the returns table, and moves from announced to arrived and refunded while three other parts act on events: the Payments service sends the money back, the Catalogue service puts saleable pieces back into stock, and the Accounts service writes the email. The page meets REQ-RET-001 (announce a return on a shipped order of one's own) and REQ-RET-002 (see returns and their status on the order page), and the rules REQ-RET-003 to REQ-RET-005. The deadlines and piece checks stand on [Sending goods back](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/sending-goods-back) and [Reporting damaged goods](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reporting-damaged-goods); the money on [Getting a refund](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/getting-a-refund); the press at the desk on [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk).

## Architecture

The shop app starts a return in the Orders service; the queue carries what happens next to the other services.

```mermaid
flowchart LR
  Shop["Shop order page"] -->|"POST /orders/:id/returns"| Orders["Orders service"]
  Desk["Desk order page"] -->|"POST /returns/:id/arrived"| Orders
  Orders --> Returns[("returns table")]
  Orders -->|"return.arrived"| Queue["Queue"]
  Queue --> Payments["Payments service"]
  Queue --> Stock["Catalogue stock"]
  Payments -->|"return.refunded"| Queue
  Queue --> Orders
  Queue --> Messages["Accounts messages"]
```

Each box is a part of the shop named in the system map: the shop order page in Shop, the desk order page in Desk, the Orders service, the returns table in PostgreSQL, the Queue, the Payments service, the Catalogue stock listener, and the Accounts messages listener.

## Modules and Files

- **Orders service** #[[folder:services/orders/src]]: #[[file:services/orders/src/returns.ts]] holds the return record, the checks and announcement (`announceReturn`), the arrival (`returnArrived`) and the listener that marks a return refunded on the event. #[[file:services/orders/src/routes.ts]] exposes the return routes and adds the returns to the answer of `GET /orders/:id`. #[[file:services/orders/src/who-asks.ts]] decides who may see an order and who may announce a return. #[[file:services/orders/src/order.ts]] holds the order fields used here (`shippedAt`, `lines`, `customerId`, `email`, `goods`, `voucher`). #[[file:services/orders/src/main.ts]] registers the listeners and the routes.
- **Shop app** #[[folder:apps/shop-web/src]]: #[[file:apps/shop-web/src/pages/order.ts]] shows the order page, the return form (`whatCanBeDone`, case `shipped`), the list of returns and the `sendBack` page handler. #[[file:apps/shop-web/src/visitor.ts]] sends a signed-out visitor to the sign-in page with the page to come back to. #[[file:packages/pages/src/forms.ts]] reads a multipart form (a picture becomes a data address) and sends the 303 redirect with a message.
- **Desk app**: #[[file:apps/desk/src/pages/order.ts]] shows the returns of an order and the press `The parcel is here` that calls `returnArrived`; its behaviour stands on [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk).
- **Other listeners**: #[[file:services/payments/src/refunds.ts]] (payments on `return.arrived` and `payment.to-return`), #[[file:services/catalogue/src/stock-question.ts]] (stock on `return.arrived`), #[[file:services/accounts/src/messages/on-events.ts]] (messages on `return.refunded`).
- **Events and data**: #[[file:packages/common/src/events.ts]] lists the topics and their listeners; #[[file:db/001-tables.sql]] defines the `returns` table and #[[file:db/002-indexes.sql]] its index.

## Interfaces

| What | Who calls or uses it | Where |
| --- | --- | --- |
| `POST /orders/:id/returns` | Shop order page, as the signed-in customer | #[[file:services/orders/src/routes.ts]] line 61 |
| `GET /orders/:id` (with `returns`) | Shop order page and desk order page | #[[file:services/orders/src/routes.ts]] lines 45-48 |
| `POST /returns/:id/arrived` | Desk order page, as a colleague | #[[file:services/orders/src/routes.ts]] lines 62-65 |
| Event `return.arrived` | Payments service and Catalogue stock | #[[file:packages/common/src/events.ts]] lines 25, 43 |
| Event `return.refunded` | Accounts messages and Orders service | #[[file:packages/common/src/events.ts]] lines 26, 44 |

- `POST /orders/:id/returns` takes the JSON body `WantedReturn` `{ lines: Array<{ productId: string; quantity: number }>; isDamaged: boolean; picture?: string }` and answers the created `Return`; the checks and refusals are listed under Error Handling.
- `POST /returns/:id/arrived` requires the `x-colleague` header, otherwise it answers 404 "We do not know this page." (`onlyColleagues`). An unknown return answers 404 "We do not know this return.".
- `announceReturn` returns the new `Return` and stores it with `returns.put`. `returnArrived` changes an announced return to arrived and sends `return.arrived` once. `listenToRefunds` listens to `return.refunded` and sets the status to refunded.
- `return.arrived` carries `{ returnId, orderId, amount, lines, isDamaged, email }`; `return.refunded` carries `{ returnId, orderId, amount, email }`.

## Data Models

### Return record

One JSON document in the `returns` table, keyed by the return number. Fields from #[[file:services/orders/src/returns.ts]] lines 13-25:

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Return number, `R-` plus the first 8 characters of a new identifier |
| `orderId` | string | The order number of the return |
| `customerId` | string | Copied from the order at announcement |
| `email` | string | Copied from the order at announcement |
| `madeAt` | string | ISO time of the announcement |
| `status` | `'announced' \| 'arrived' \| 'refunded'` | Stored status; starts as announced |
| `isDamaged` | boolean | Whether the customer ticked **It arrived damaged** |
| `picture` | string or null | The picture's data address, empty (`null`) when none was sent |
| `lines` | `OrderLine[]` | The chosen order lines (productId, name, quantity, price, category) |
| `amount` | number (Cents) | Refund amount fixed at announcement |

The table is `returns (id text primary key, data jsonb not null, made_at timestamptz not null default clock_timestamp())` #[[file:db/001-tables.sql]] line 7, with a GIN index on `data` #[[file:db/002-indexes.sql]] line 2. Every read of an order's returns uses `returns.all({ orderId })`, which returns them oldest first by `made_at, id` (#[[file:packages/common/src/postgres-table.ts]] lines 11 and 16-22).

### What else changes this data

The code graph (`nxgraph_callers` on `returns`, `orders`, `payments`, `stock`) and a search for the table registration found no program outside the list above that writes the `returns` table: it is registered only in #[[file:services/orders/src/main.ts]] line 14 and written only by #[[file:services/orders/src/returns.ts]]. The `payments` table is registered only in #[[file:services/payments/src/main.ts]] line 12 and is also filled for the demo order by the developer seed tool #[[file:tools/seed.ts]] line 39. The `stock` table is written by #[[file:services/catalogue/src/stock-question.ts]] (see [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall)). No job, screen or other service writes these records.

## Algorithms and Logic

1. **Announcement** (`announceReturn`, #[[file:services/orders/src/returns.ts]] lines 42-56). The order is first fetched by `ownOrder`, so only the signed-in customer who owns it reaches the function and another customer or the desk gets 404. `checkMayComeBack` refuses an order without `shippedAt` (409 "This order has not left our hall yet.") and then checks the damage or return deadline (those branches stand on Reporting damaged goods and Sending goods back). Lines with `quantity > 0` are kept; each is looked up in the order lines, a live plant without a damaged return is refused, the remaining pieces are counted as the ordered quantity less all lines of earlier returns of the same order, and a non-integer or too large quantity is refused. An empty result is refused. The record is built with `id: R-${newId().slice(0, 8)}`, status `announced`, the order's `customerId` and `email`, the clock time, the damage flag, the picture or null, the lines and `amount: refundFor(order, lines)`, then written with `put`.
2. **Return number and page message**. The shop `sendBack` (#[[file:apps/shop-web/src/pages/order.ts]] lines 77-83) calls the route and answers a 303 redirect to `/orders/<orderId>` with the message `Please write <return number> on your parcel.` (#[[file:packages/pages/src/forms.ts]] lines 11-14).
3. **Reading returns** (`GET /orders/:id`, #[[file:services/orders/src/routes.ts]] lines 45-48). The answer adds `returns.all({ orderId })`. The order page prints one line per return `Return <id>, <amount>: <phrase>` with the phrases `we wait for your parcel`, `your parcel is here` and `your money is on its way` (#[[file:apps/shop-web/src/pages/order.ts]] line 16 and line 44). The map runs over the oldest-first list.
4. **Arrival** (`returnArrived`, #[[file:services/orders/src/returns.ts]] lines 59-67). `returns.change` sets the status from `announced` to `arrived` only when the stored status is `announced`; `isNew` records that change, and only then is `return.arrived` sent. With the production table `change` locks the row (`select … for update`, #[[file:packages/common/src/postgres-table.ts]] lines 16-22), so two colleagues pressing at once produce one event.
5. **Refunded status**. On `return.refunded`, `listenToRefunds` sets the return's status to `refunded` (#[[file:services/orders/src/returns.ts]] lines 69-71). The return's amount, customer and email are not touched by the status changes (REQ-RET-003).
6. **No change or withdrawal**. No route or function changes a return's lines or removes a return; the only writes are the new record, the status to arrived and the status to refunded (REQ-RET-004, concluded).
7. **Repeated announcement**. `POST /orders/:id/returns` has no request identifier, unlike `POST /orders` (routes.ts lines 31-36); a repeated send creates another return while the remaining pieces allow it (REQ-RET-001.11). Nothing locks the order between the read of `earlier` and the `put`, so two simultaneous announcements can read the same remaining pieces (see the flag on REQ-RET-SEND-001.5 on [Sending goods back](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/sending-goods-back)).

## Error Handling

| Code | Status | Message | Where |
| --- | --- | --- | --- |
| `not_shipped` | 409 | This order has not left our hall yet. | returns.ts line 35 |
| `too_late` (damage) | 409 | Please tell us about damage within 7 days. | returns.ts line 37 ([Reporting damaged goods](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reporting-damaged-goods)) |
| `too_late` (return) | 409 | An order can be sent back within 30 days. | returns.ts line 39 ([Sending goods back](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/sending-goods-back)) |
| `wrong_input` (picture) | 400 | Please add a picture of the damage. | returns.ts line 38 |
| `plants_stay` | 409 | We take plants back only when they arrived damaged. | returns.ts line 47 |
| `wrong_input` (quantity) | 400 | Of <product name> you can send back <remaining>. | returns.ts line 49 |
| `wrong_input` (empty) | 400 | Please choose what you send back. | returns.ts line 52 |
| `not_found` | 404 | We do not know this product. | returns.ts line 46 |
| `not_found` | 404 | We do not know this order. | who-asks.ts lines 10-20 |
| `not_found` | 404 | We do not know this return. | returns.ts lines 61-64 |
| `not_found` | 404 | We do not know this page. | who-asks.ts lines 22-26 |

The shop app catches a `Refused` error: a GET shows the message on an error page with the status of the refusal, and a POST returns to the referring page with the message in the address (#[[file:apps/shop-web/src/routes.ts]] lines 14-35). The queue retries a message that fails until the work succeeds, starting at 1 second and doubling the wait up to 60 seconds (#[[file:packages/common/src/valkey-queue.ts]] lines 29-39), so every listener above must stand being handled twice.

## Testing Strategy

- #[[file:test/returns.test.ts]] proves the 30-day boundary (accepted at 30 days, refused a millisecond later, lines 18-30), the piece limit and empty selection (lines 32-37), the plant, picture and 7-day refusals (lines 39-46), the refund and status after arrival, the damaged goods not returning to stock and the email text (lines 48-56), and the voucher amount (lines 58-61).
- #[[file:test/pages.test.ts]] proves the return form with a picture and the message `Please write R-` (lines 55-80) and that a signed-out request to a return form goes to sign-in with the order page as the return page (lines 82-85).
- Not covered by a test: the return status phrases on the order page, the oldest-first order, the simultaneous announcement case, and the listener that sets the status to refunded. These are described from the code above.

## How this design meets the criteria

| Criterion | Where met |
| --- | --- |
| AC-RET-001.1 | Shop order page, `whatCanBeDone` case `shipped`, #[[file:apps/shop-web/src/pages/order.ts]] lines 27-29 |
| AC-RET-001.2 | `switch (order.status)` default in the same file, lines 23-31 |
| AC-RET-001.3 | `sendBack`, lines 77-81; route #[[file:services/orders/src/routes.ts]] line 61 |
| AC-RET-001.4 | `announceReturn` record, #[[file:services/orders/src/returns.ts]] lines 53-54 |
| AC-RET-001.5 | Return number `R-` + 8 characters, returns.ts line 53 |
| AC-RET-001.6 | `sendBack` redirect, order.ts line 82; `goTo` #[[file:packages/pages/src/forms.ts]] lines 11-14 |
| AC-RET-001.7 | `checkMayComeBack`, returns.ts line 35; status 409 #[[file:packages/common/src/refused.ts]] line 3 |
| AC-RET-001.8 | order.ts line 78; `toSignIn` #[[file:apps/shop-web/src/visitor.ts]] line 40 |
| AC-RET-001.9 | `orderFor` and `ownOrder` #[[file:services/orders/src/who-asks.ts]] lines 10-20; 404 message refused.ts line 8 |
| AC-RET-001.10 | `ownOrder` who-asks.ts lines 17-20; route routes.ts line 61 |
| AC-RET-001.11 | `returns.put(made)` returns.ts line 54 and `returns.all` routes.ts line 47 |
| AC-RET-001.12 | `picture: wanted.picture || null` returns.ts line 53 |
| AC-RET-001.13 | All checks run before `returns.put`, returns.ts lines 42-54 |
| AC-RET-002.1 | Order page return line, order.ts line 44 |
| AC-RET-002.2 | Phrase for announced, order.ts line 16 |
| AC-RET-002.3 | Phrase for arrived, order.ts line 16 |
| AC-RET-002.4 | Phrase for refunded, order.ts line 16 |
| AC-RET-002.5 | `returns.all` oldest first #[[file:packages/common/src/postgres-table.ts]] line 11 and order.ts line 44 |
| AC-RET-002.6 | Map over `order.returns` prints nothing when empty, order.ts line 44 |
| AC-RET-002.7 | `shown` #[[file:packages/common/src/money.ts]] line 7 and order.ts line 44 |
| REQ-RET-003 | Copied fields returns.ts line 53; status changes returns.ts lines 61-64 and 70 |
| REQ-RET-004 | No route or function removes or edits lines; routes.ts lines 61-65 and returns.ts lines 59-71 (concluded) |
| REQ-RET-005 | English return phrases and line, order.ts lines 16 and 44 |