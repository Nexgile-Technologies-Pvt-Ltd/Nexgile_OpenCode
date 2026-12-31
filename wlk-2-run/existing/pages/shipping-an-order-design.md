---
inclusion: manual
kind: system-design
scope: feature
feature: shipping-an-order
---

# Shipping an order design

This is the design of the feature **Shipping an order**.

## Overview

The orders service offers one route, `POST /orders/:id/shipped`, which a colleague calls to record that a paid order was handed to the carrier. The route requires the colleague reference; it changes the order to shipped, stores the shipping time and sends `order.shipped` once, so the accounts service writes the email described on Emails about orders. It refuses orders that are not paid and, from 1 December to 15 February by UTC date, orders that contain a live plant. Repeating the request for a shipped order changes nothing and sends no message. No page of the shop or the desk calls this route and no timer runs it; nothing contacts a carrier or stores a tracking number. Payment, returns and the order pages are described by Paying for an order by card, Returns and refunds and Viewing my orders. Main files: #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/frost.ts]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts]]; the code stands in #[[folder:quillfern-dev18-jdkql/quillfern-shop//services/orders/src]].

## Architecture

```mermaid
flowchart LR
  D["Desk app: signed-in colleague"] -.->|no route calls it today| R["Orders: POST /orders/:id/shipped"]
  R --> S["shipOrder"]
  S --> T["Orders table: status shipped"]
  S -->|order.shipped| M["Accounts: messages listener"]
  M --> B["Outbox: messages table"]
```

The boxes are the desk app, which has no route to the shipping request today, the shipping route of the orders service, `shipOrder`, the orders table, the messages listener of the accounts service and the outbox in the messages table.

## Components and Interfaces

### Route and rights
`orderRoutes` in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L28-L66]] registers `POST /orders/:id/shipped` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L57-L60]]; it calls `onlyColleagues(request)` and then `shipOrder(deps, id)` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L58-L59]]. `onlyColleagues` reads the header `x-colleague` and throws `notFound('page')` when it is absent #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/who-asks.ts#L22-L26]]; that answers status 404 with "We do not know this page." #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/refused.ts#L8]]. The desk app makes this header from the colleague it reads in the signed cookie #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/colleague.ts#L23-L27]], but neither the desk routes #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/routes.ts#L34-L40]] nor the shop routes call the shipping route. Concluded: the only callers of the route in the repository are tests #[[file:quillfern-dev18-jdkql/quillfern-shop//test/shipping.test.ts#L11-L21]], #[[file:quillfern-dev18-jdkql/quillfern-shop//test/order.test.ts#L13-L16]].

### shipOrder
`shipOrder({ orders, queue, clock }, orderId)` in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L9-L20]]:

- passes the order through `orders.change`, which locks the row #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L11]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L16-L22]];
- when the stored status is shipped, returns the order unchanged and leaves `isNew` false #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L12]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L15]];
- when the stored status is not paid, throws `Refused('not_paid', 'Only a paid order can be shipped.')` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L13]], which the router answers with status 409 and `{code, message}` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/refused.ts#L2-L6]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L34-L35]];
- when `isFrostTime(clock.now())` and any line has the category `plants`, throws `Refused('frost', 'Plants are not shipped before 16 February.')` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L14]];
- otherwise sets `isNew`, changes the status to shipped through `moved` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L15-L16]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L43-L45]], and stores `shippedAt` as `clock.now().toISOString()` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L16]];
- after the change, when `isNew`, sends `order.shipped` with `{ orderId, email }` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L18]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L24]];
- an order number that is not found makes `orders.change` return null #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L17-L18]], and `need(..., 'order')` throws `notFound('order')`: status 404, "We do not know this order." #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L11]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L17]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/refused.ts#L8]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/refused.ts#L12-L14]].

### Frost time
`isFrostTime(date)` in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/frost.ts#L1-L5]] takes the UTC month and day (`getUTCMonth() + 1`, `getUTCDate()`) and is true for December, January and February up to and including day 15; it is false on 30 November and from 16 February on #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/frost.ts#L3-L4]]. The orders service calls it with its real clock #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L14]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L14]].

### The message and the email
The orders service sends `order.shipped` only when the change was new #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L18]]. The accounts service listens to `order.shipped` with listener `messages` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L42]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/on-events.ts#L10]] and writes `shippedMessage(orderId)` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/texts.ts#L15]] into the outbox; the subject, text and language of that email are described on Emails about orders. The outbox stores the record in the `messages` table #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L20]].

## Data Models

`Order` in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L21-L44]] is the record in table `orders` #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L6]]. Fields used here: `id`, `status` with the value `shipped` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L8]], `lines` with each line's `category` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L17-L19]], `email`, `shippedAt` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L39]] and `history` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L40]]. `shippedAt` is the time from which the return periods are counted #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/returns.ts#L35-L39]].

## Error Handling

- Request without a colleague reference, including a customer request: 404 "We do not know this page." from `onlyColleagues` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/who-asks.ts#L22-L25]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/refused.ts#L8]]; the router answers a `Refused` as JSON with its status #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L34-L35]].
- Unknown order: 404 "We do not know this order." #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L11]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L17]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/refused.ts#L12-L14]].
- Order not paid: 409 `not_paid`, "Only a paid order can be shipped." #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L13]].
- Live plants in frost time: 409 `frost`, "Plants are not shipped before 16 February." #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L14]]; because the callback throws inside `orders.change`, the transaction rolls back and the order stays paid with its history unchanged #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L16-L22]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/table.ts#L13-L14]].
- Repeated request on a shipped order: returned unchanged, no message, also during frost time, because the shipped check comes first #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L12]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L18]].
- Two colleagues at once: `orders.change` locks the order row, so one change sees paid and sets shipped with `isNew = true`, the other sees shipped and returns #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L11-L18]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L16-L22]].
- Queue or database fails while sending `order.shipped`: `queue.send` runs after the order was stored #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L16-L18]]; an exception becomes status 500 "Something went wrong on our side. Please try again." from the router #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L36-L37]] while the order stays shipped. Called again, the route returns the shipped order and sends no email, so the email of that shipment is not retried by this code. See What is not known.

## What else changes this data

Searched the code for the table `orders` (`table('orders')` and `orders.`); the code graph has no symbol for the table use (`nxgraph_callers` returned only unrelated symbols named orders). Other writers of `orders`:

- #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L46]] creates the order; #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L12-L17]] changes the status on a card answer; #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L12-L16]] cancels; #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/change-address.ts#L9-L13]] changes the address; #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L10-L16]] confirms or cancels after the stock check; #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L14-L20]] moves submitted orders to checking and cancels refused orders after 24 hours; #[[file:quillfern-dev18-jdkql/quillfern-shop//tools/seed.ts#L25-L37]] writes a seeded shipped order.
- No other code sets the status shipped; the only shipped orders come from `shipOrder` or the seed tool. The returns code reads `shippedAt` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/returns.ts#L35]].
- The `messages` table is written only by `outboxIn` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L20]].

## Testing Strategy

- #[[file:quillfern-dev18-jdkql/quillfern-shop//test/shipping.test.ts#L5-L12]]: checks the four frost boundaries 30 November, 1 December, 15 February and 16 February, and refuses a plant order on 10 December with `frost`; proves AC-ORDER-SHIP-002.1 to AC-ORDER-SHIP-002.5.
- #[[file:quillfern-dev18-jdkql/quillfern-shop//test/shipping.test.ts#L14-L24]]: refuses an unpaid order with `not_paid`, ships a paid order, ships it a second time and sees one "on its way" email; proves AC-ORDER-SHIP-001.5, AC-ORDER-SHIP-001.6 and AC-ORDER-SHIP-001.9.
- #[[file:quillfern-dev18-jdkql/quillfern-shop//test/order.test.ts#L13-L16]]: after shipping the history ends in shipped and the email "Order <id> is on its way" is the newest; proves AC-ORDER-SHIP-001.2 and AC-ORDER-SHIP-001.4.
- #[[file:quillfern-dev18-jdkql/quillfern-shop//test/order.test.ts#L54]]: a customer reference on the shipping route is refused with `not_found`; proves AC-ORDER-SHIP-001.8.
- #[[file:quillfern-dev18-jdkql/quillfern-shop//test/pages.test.ts#L68-L77]] uses the shipping request to prepare a return; it does not exercise a page, because none calls the route.
- #[[file:quillfern-dev18-jdkql/quillfern-shop//test/returns.test.ts#L8-L15]] also ships a paid order through the route to prepare returns.
- Checked by reading only: no page calls the route (AC-ORDER-SHIP-003), the rollback on a frost refusal (AC-ORDER-SHIP-002.7) and two shipping requests at the same moment (AC-ORDER-SHIP-001.9).

## Decisions

- The frost months 1 December to 15 February come from commit 1bc93bc ("Parcels with plants stay here while it freezes") and the comment in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/frost.ts#L1-L4]]; no handbook or ticket states this rule.
- Shipping only a paid order is the check in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L13]]; the handbook section "10. What happens after the order" says the card is charged when the parcel leaves the hall, which differs and is flagged on the page of Orders being checked and confirmed.
- Shipping is a colleague action and not automatic: the route #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L57-L60]] requires a colleague, and no job or page calls it. The customer-service interview (working material) says orders are "On its way" in the evening and that the desk has no button; the code matches "no button" and has no automatic step, and the difference stands as a flag on the feature page.

## What is not known

- How an order is shipped in the running shop today: no screen calls `POST /orders/:id/shipped` and no job does it; the tests call it as a colleague. Whether a colleague calls the service directly or a page is still missing is not known.
- No carrier is contacted and no tracking number exists; the handbook section "10. What happens after the order" says the parcel is handed to Dapplepost. This is in the list of promises that only the documents make.
- If the queue is down after the order row was stored, the shipment is stored without the email and a repeat does not send it; no code handles this. Whether this is acceptable is not known.
- The customer-service interview says a text message goes to the phone when the parcel is at the door (handbook section "12. Follow an order"); no code sends one. Flag on the feature page and on Emails about orders.