---
inclusion: manual
kind: system-design
scope: feature
feature: orders-being-checked-and-confirmed
---

# Orders being checked and confirmed design

This is the design of the feature **Orders being checked and confirmed**.

## Overview

The orders service moves orders forward on its own after the time to change one's mind. A loop inside the orders service runs one round when the service starts and then every 30 seconds; the round moves orders from submitted to checking and sends order.to-check to the catalogue service. The catalogue answers with stock.answered; the orders service then changes the order to confirmed (and sends order.confirmed to payments) or to cancelled with the reason "Sold out: ..." (and sends order.cancelled). The same round ends a refused order whose waiting time for another card has passed, with the reason "It was not paid within 24 hours". The wait itself, the stock records, the card charge, the emails and the pages are described by the features Placing an order, Preparing and packing an order, Paying for an order by card, Paying again after a refused card, Emails about orders and Following and changing orders. The main files are #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/settings.ts]]; the code stands in #[[folder:quillfern-dev18-jdkql/quillfern-shop//services/orders/src]].

## Architecture

```mermaid
flowchart LR
  R["Orders: oneRound worker"] -->|order.to-check| C["Catalogue: stock listener"]
  C -->|stock.answered| A["Orders: listenToStock"]
  A -->|order.confirmed| P["Payments: charge card"]
  A -->|order.cancelled| M["Accounts: messages"]
  A -->|order.cancelled| P
  A -->|stock.to-release| C
  R -->|cancelOrder after 24 h| K["Orders: cancelOrder"]
  K -->|order.cancelled| M
  K -->|stock.to-release| C
```

The boxes are the round of the orders worker, the stock listener of the catalogue, the answers listener of the orders service, the payments service, the messages listener of the accounts service and the cancellation step of the orders service.

## Components and Interfaces

### The worker round
`oneRound(deps)` in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L10-L21]] is called in a loop in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L21-L24]]; the interval is `EVERY_MS` = 30 seconds #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/settings.ts#L7-L8]]. Each round:

1. Reads all orders with status submitted #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L12]] and keeps those whose `graceUntil` is at or before now; `isPast` compares with `<=` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/clock.ts#L19]].
2. Inside `orders.change` sets status checking when the stored status is still submitted, and records `goesOn` from the stored record #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L14-L17]]; `moved` appends the history entry #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L43-L45]].
3. Sends `order.to-check` with the order id and lines only when the change was made #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L18]].
4. Reads all orders with status refused #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L20]], keeps those with `waitsUntil !== null` and at or before now, and calls `cancelOrder(deps, id, NOT_PAID)` with `NOT_PAID = 'It was not paid within 24 hours'` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L7]].

If a round throws, the catch writes `the round of the worker failed` with the error to the error output and the loop sleeps again #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L22-L23]].

### The stock answer
`listenToStock` in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L7-L22]] listens to `stock.answered` with listener name `orders` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L35]]. On each message it calls `orders.change(orderId, ...)` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L10-L16]]:

- status checking, missing list empty: status confirmed with a history entry at now and no reason #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L12-L13]]; after the change sends `order.confirmed` with orderId, total and cardId #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L19]].
- status checking, missing list not empty: status cancelled with reason `Sold out: <names>`, names taken from the order's lines in line order #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L14-L15]]; sends `order.cancelled` with orderId, email, reason and lines #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L20]].
- order already cancelled and missing list empty: sends `stock.to-release` with orderId and lines #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L11]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L18]].
- order already confirmed: status and history stay, and `order.confirmed` is sent again #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L12]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L19]].
- order in submitted, refused, paid or shipped, or cancelled with missing products: no message #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L12]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L18-L20]].
- no order with that id: `orders.change` returns null and the listener returns #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L17]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L17-L18]].

### The cancellation after 24 hours
`cancelOrder` in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L10-L22]] is called with the reason `NOT_PAID`. It throws `already_paid` for orders in confirmed, paid or shipped #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L7]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L14]]; for a cancelled order it returns without sending #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L15]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L17]]; otherwise it sets status cancelled and clears `waitsUntil` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L15]], sends `stock.to-release` when the previous status was refused #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L18-L19]], and sends `order.cancelled` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L20]].

### Queue contracts
Topics and listeners are fixed in #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L11-L45]]: `order.to-check` (orders to catalogue), `stock.answered` (catalogue to orders), `order.confirmed` (orders to payments), `order.cancelled` (orders to messages and payments), `stock.to-release` (orders to catalogue). A listener not on the list fails when it registers #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/queue.ts#L9-L11]]; the tests check that every topic has a listener #[[file:quillfern-dev18-jdkql/quillfern-shop//test/queue.test.ts#L9-L11]].

## Data Models

`Order` in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L21-L45]] is the record in table `orders` #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L6]]. Fields used here: `id`, `status` (one of #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L8]]), `graceUntil`, `waitsUntil`, `lines`, `total`, `cardId`, `email` and `history` with `{at, status, why}`, where `at` is an ISO 8601 string from `toISOString()` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L44]]. The queue messages have the shapes in #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L11-L27]].

## Error Handling

- A round that throws: logged with `the round of the worker failed`, the loop continues after 30 seconds #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L22-L23]].
- Concurrent changes: `orders.change` locks the row with `select ... for update` inside a transaction and rolls back when the callback throws #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L16-L22]]; the worker reads the status inside the change #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L14-L18]], so an order cancelled or paid in the meantime is not changed or messaged.
- Duplicate queue delivery: the Valkey queue keeps a message in its `doing` list until the listener finishes, so a crash repeats it #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L7-L10]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L22-L40]]. A repeated `stock.answered` for a confirmed order sends `order.confirmed` again; the payments listener ignores a payment that is neither absent nor waiting #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L47-L50]].
- Unknown order on `stock.answered`: `orders.change` returns null and the listener returns #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L17]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L17-L18]].
- `cancelOrder` on an order in confirmed, paid or shipped throws `already_paid` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L14]]; the worker does not reach this because it selects refused orders only #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L20]].

## What else changes this data

Searched the code for the table `orders` (`table('orders')` and `orders.`); the code graph has no symbol for the table use (`nxgraph_callers` returned only unrelated symbols named orders). Besides this feature's files, the table `orders` is:

- created by #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L46]] (Placing an order);
- changed by #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L12-L17]] (Paying for an order by card), #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L12-L16]] (Cancelling an order), #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/change-address.ts#L9-L13]] (Changing the delivery address) and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L11-L17]] (Shipping an order);
- read by #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order-list.ts#L14]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L36]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L45-L47]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/who-asks.ts#L10-L13]];
- filled by the seed tool #[[file:quillfern-dev18-jdkql/quillfern-shop//tools/seed.ts#L25-L37]].

No other program starts a round or sends the messages of this feature; the round is the only automatic writer that acts on the statuses submitted and refused.

## Testing Strategy

- #[[file:quillfern-dev18-jdkql/quillfern-shop//test/order.test.ts#L4-L17]] sends an order through submitted, checking, confirmed, paid and shipped after the round and checks the card charge; it proves AC-ORDER-AUTO-001.2, AC-ORDER-AUTO-002.1, AC-ORDER-AUTO-002.2 and AC-ORDER-AUTO-002.3.
- #[[file:quillfern-dev18-jdkql/quillfern-shop//test/order.test.ts#L19-L29]] has one product at 0 pieces: status cancelled with reason `Sold out: rake`, pieces returned, no charge; it proves AC-ORDER-AUTO-003.1, AC-ORDER-AUTO-003.2 and AC-ORDER-AUTO-003.5.
- #[[file:quillfern-dev18-jdkql/quillfern-shop//test/cancel-order.test.ts#L39-L49]] follows a refused order to the 24-hour boundary and back: refused at 24 hours minus 1 minute, cancelled 1 minute later, pieces back; it proves AC-ORDER-AUTO-004.1, AC-ORDER-AUTO-004.5 and AC-ORDER-AUTO-004.6.
- #[[file:quillfern-dev18-jdkql/quillfern-shop//test/payment.test.ts#L49-L62]] covers a silent Brackenpay with retries after 1, 5 and 15 minutes and the card counted as refused; the orders side reacts to `payment.answered` as described on Paying for an order by card.
- #[[file:quillfern-dev18-jdkql/quillfern-shop//test/queue.test.ts#L9-L11]] checks that every topic has at least one listener.
- Checked by reading, not by a test: the repeated `order.confirmed` on a repeated answer (AC-ORDER-AUTO-002.4), the release when cancelled while checking (AC-ORDER-AUTO-002.5) and the worker error path (AC-ORDER-AUTO-001.8).
- The tests run with `bun test` and need neither the database nor the queue #[[file:quillfern-dev18-jdkql/quillfern-shop//README.md#L22]].

## Decisions

- The round is a loop in the orders service process and not a separate job: the README describes the orders service as "Orders until they are shipped, cancelled or sent back; a round every 30 seconds" #[[file:quillfern-dev18-jdkql/quillfern-shop//README.md#L11]]; no record states why it runs inside the process.
- The 24-hour wait for another card comes from ticket SHP-21 ("Keep the order for 24 hours. Three tries in all, with the first one."); the handbook section "11. Change your mind" says what was set aside for a cancelled order goes back on the shelf by itself.
- Status names in the code are shown to customers with other words in #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L12-L14]]; the desk page shows the code words #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/pages/order.ts#L11]].

## What is not known

- Why the round runs every 30 seconds is not stated anywhere.
- The default of the setting `GRACE_MINUTES` was changed from 15 to 1 minute on 9 September 2026 for the garden fair (ticket SHP-17, commit b5036bb); the ticket asks to put it back to 15 minutes afterwards, the handbook section "11. Change your mind" says 15 minutes, and the code and compose.yaml still say 1 minute #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/settings.ts#L5]], #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L23]]. The wait is described on the page of Placing an order; whether 1 minute is intended is not known here.
- Nothing in the code says why the card is charged at confirmation instead of when the parcel leaves the hall, as the handbook says; the difference stands as a flag on the feature page.