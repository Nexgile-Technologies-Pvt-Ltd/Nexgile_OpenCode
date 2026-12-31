---
inclusion: manual
kind: system-design
scope: feature
feature: paying-again-after-a-refused-card
---

# Paying again after a refused card design

## Overview

This is the design of the feature Paying again after a refused card. It covers the "Pay again" form on the page of an order, the route that stores the new card and asks Payments for another try, the checks in Payments, the refusal in Orders with its 24-hour waiting time, and the cancellation after three tries or 24 hours. It meets REQ-ORDER-PAY-AGAIN-001 to REQ-ORDER-PAY-AGAIN-003. The card checks, the charge and the retries when Brackenpay is silent are designed with Paying for an order by card.

## Architecture

```mermaid
flowchart LR
  U[Order page in the shop] -->|POST /orders/:id/pay| S[Shop pay again page]
  S -->|POST /cards| C[Payments cards]
  S -->|POST /payments/:orderId/again| R[Payments pay again route]
  R --> PA[payAgain]
  PA -->|refused to waiting, tries plus one| PT[(payments table)]
  PA -->|charge| BP[Brackenpay]
  PT -->|payment.answered paid false| OA[Orders payment-answer]
  OA -->|refused and waitsUntil| OT[(orders table)]
  OA -->|order.refused| Q[Queue]
  W[Orders worker every 30 seconds] -->|refused and waitsUntil passed| X[cancelOrder]
  X -->|stock.to-release and order.cancelled| Q
  Q -->|order.cancelled| CL[Payments close refused payment]
```

The boxes are the order page #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L20-L32]], the shop handler of `POST /orders/:id/pay` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L69-L75]] registered in #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L48-L48]], the Payments card route #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/routes.ts#L17-L23]], the pay-again route and function #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/routes.ts#L29-L33]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/pay-again.ts#L6-L18]], the `payments` table #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L10-L10]], Brackenpay #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/brackenpay.ts#L23-L45]], Orders `listenToPayments` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L10-L22]], the `orders` table #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L6-L6]], the Queue #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L31-L45]], the worker round #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L10-L21]], `cancelOrder` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L10-L22]] and the payment close listener #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/refunds.ts#L20-L22]].

## Components and Interfaces

### The order page and the Pay again form

`whatCanBeDone` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L20-L32]] chooses the forms by status. Only for `refused` it shows `<h2>Pay again</h2>` with the card fields of #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L14-L16]] and the button "Pay again" (line 26); the same branch also shows the "Cancel the order" button, whose rules are on [Cancelling an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/cancelling-an-order). `STATUS_WORDS` maps `refused` to "Your card was refused" #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L12-L15]]. The page needs a signed-in customer and asks Orders `GET /orders/:id` with header `x-customer-id` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L34-L36]]; Orders answers an order of somebody else as not found #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/who-asks.ts#L9-L14]].

The handler `payAgain` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L69-L75]] sends a person who is not signed in to `/sign-in?back=/orders/<id>` (line 70), reads the card fields, calls Payments `POST /cards` with `x-customer-id` (line 72), then Payments `POST /payments/<orderId>/again` with `{ cardId }` and `x-customer-id` (line 73). It redirects to the page of the order with:
- "Your card was refused: <reason>. Tries left: <triesLeft>." when the status is `refused` and `triesLeft > 0`;
- "Your card was refused: <reason>. The order is cancelled." when the status is `refused` and `triesLeft` is 0;
- "Thank you! The payment is on its way." for any other answer (line 74).

### `payAgain` in Payments

#[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/pay-again.ts#L5-L18]]. It reads the card and refuses with 404 "We do not know this card." when the card is missing or belongs to another customer (lines 7-8). In one `payments.change` on the order number (line 10):

- 404 "We do not know the order." when the payment is missing (line 17) or belongs to another customer (line 11);
- 409 `order_cancelled` "This order was cancelled. Please place it again." when the status is `closed` (line 12);
- the payment unchanged when the status is not `refused` (line 13); `charge` is then not called (line 18), so a second request after a paid or waiting payment charges nothing;
- 409 `too_many_tries` "We tried 3 times. This order cannot be paid any more; please place it again." when `tries >= 3` (line 14);
- otherwise it sets `cardId` to the new card, `status: 'waiting'`, `tries: p.tries + 1`, `reason: null` (line 16) and calls `charge` (line 18), which sends `payment.answered` to Orders as designed with Paying for an order by card.

`payments.change` locks the payment record with `select ... for update` in a transaction #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L16-L22]], so of two requests at the same moment the second finds status `waiting` and does not charge again. The route requires `x-customer-id`; without it it answers 404 "We do not know this page." #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/routes.ts#L9-L12]].

### Refusal, waiting time and cancellation in Orders

`listenToPayments` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L10-L22]] on `payment.answered`:

- an order whose status is not `confirmed` or `refused` stays unchanged (line 13);
- `paid: true` moves the order to `paid` and sets `waitsUntil: null` (line 15); the rest of that branch is designed with Paying for an order by card;
- `paid: false` moves the order to `refused` with the reason in its history and sets `waitsUntil` to `o.waitsUntil ?? now + WAIT_FOR_CARD_MS` (line 16), where `WAIT_FOR_CARD_MS` is 24 hours (line 8); the first refusal sets the time, later refusals keep it;
- when `triesLeft === 0` it calls `cancelOrder` with reason "The card was refused three times" (line 20); otherwise it sends `order.refused` with `{ orderId, email, reason }` (line 21, #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L23-L23]]).

The worker round #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L10-L21]] runs every 30 seconds (`EVERY_MS`, #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/settings.ts#L8-L8]], loop in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L21-L24]]). In each round it reads all orders with status `refused` and cancels those with `waitsUntil` not null and `isPast(waitsUntil)` (true at or after the time, #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/clock.ts#L19-L19]]) with reason `NOT_PAID` = "It was not paid within 24 hours" (worker lines 7 and 20). Because the round looks only at `refused`, a paid order is not cancelled.

`cancelOrder` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L10-L22]] moves the order to `cancelled` with the reason and `waitsUntil: null` (line 15); when the order was `refused` it sends `stock.to-release` with the lines (line 19), and it sends `order.cancelled` with `{ orderId, email, reason, lines }` (line 20, #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L22-L22]]). The Payments listener on `order.cancelled` changes a payment in status `refused` to `closed` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/refunds.ts#L20-L22]].

## Data Models

### Order fields used here

The record is in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L21-L41]]: the order has `status` (`submitted`, `checking`, `confirmed`, `refused`, `paid`, `shipped`, `cancelled`), `waitsUntil` (ISO time or null; set at the first refusal to 24 hours later and cleared when paid or cancelled) and `history` (each change adds `{ at, status, why }` by `moved` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L43-L45]]).

### Payment fields used here

#[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/payment.ts#L11-L26]]: `id` is the order number, `cardId` changes to the new card on a retry, `status` (`waiting`, `paid`, `refused`, `closed`), `tries` starts at 1 and is raised by 1 for each retry, `reason` holds the reason of the last answer, `refunded` the amount refunded.

### Messages

| Message | Payload | Where |
| --- | --- | --- |
| `payment.answered` | `{ orderId, paid, reason, triesLeft }` | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L18-L18]] |
| `order.refused` | `{ orderId, email, reason }` | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L23-L23]] |
| `order.cancelled` | `{ orderId, email, reason, lines }` | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L22-L22]] |
| `stock.to-release` | `{ orderId, lines }` | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L14-L15]] |

## What else changes this data

The `orders` table is also changed by placing an order #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L46-L46]], the address change #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/change-address.ts#L9-L13]], the stock answer #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L10-L16]], shipping #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L11-L18]] and returns #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/returns.ts#L42-L67]]; each belongs to its own feature. The `payments` table is also changed by the charge and its answers #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L21-L44]], the refunds #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/refunds.ts#L5-L22]] and the developer seed tool, which writes one paid payment #[[file:quillfern-dev18-jdkql/quillfern-shop//tools/seed.ts#L39-L39]].

## Decisions

- Three tries in all, with the first charge as try 1: `MOST_TRIES = 3` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L7-L8]]; ticket SHP-21 and handbook 09 say the same. `tries` is raised when a retry is started and never on a silence retry of the same try #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/pay-again.ts#L16-L16]].
- The 24 hours run from the first refusal and not from a later one, because line 16 keeps an existing `waitsUntil`; ticket SHP-21 says "Keep the order for 24 hours" and the refusal email says "24 hours after the first try" #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/texts.ts#L13-L13]].
- After the third refusal the order is cancelled at once (tries left 0) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L20-L20]]; if the customer simply stops, the worker cancels it at the first round at or after the 24 hours #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L20-L20]]. Handbook 09 and ticket SHP-21 say both.
- The pieces of a refused order were already taken by the hall when the order was checked, so cancelling a refused order sends `stock.to-release` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L18-L19]]; the comment says that an order cancelled while the hall counts gets its pieces back with the hall's answer.
- A retry moves the payment to `waiting` before calling `charge` inside the locked change, so a second page at the same moment finds `waiting`, changes nothing and charges nothing #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/pay-again.ts#L10-L18]].

## Error Handling

| Situation | Answer | Where |
| --- | --- | --- |
| order page or Pay again form without a session | 303 to sign-in with `back` to the order page; message "Please sign in first." | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L34-L36]], #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L69-L71]] |
| card invalid | 400 from Payments with the card messages of the design of Paying for an order by card | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/card-check.ts#L19-L29]] |
| card of another customer or unknown card | 404 "We do not know this card." | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/pay-again.ts#L7-L8]] |
| order of another customer, unknown order or no payment | 404 "We do not know the order." | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/pay-again.ts#L10-L11]] |
| order cancelled, payment closed | 409 "This order was cancelled. Please place it again." | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/pay-again.ts#L12-L12]] |
| 3 tries already used | 409 "We tried 3 times. This order cannot be paid any more; please place it again." | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/pay-again.ts#L14-L14]] |
| payment waiting or paid | no change, no charge; the route answers the payment and the page says "Thank you! The payment is on its way." | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/pay-again.ts#L13-L18]], #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L74-L74]] |
| no `x-customer-id` on the Payment routes | 404 "We do not know this page." | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/routes.ts#L9-L12]] |
| two Pay again requests at once | the locked `change` lets one move the payment out of `refused`; the other finds it not `refused` | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L16-L22]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/pay-again.ts#L10-L18]] |
| Brackenpay silent on the new try | the charge stays waiting and is asked again as designed with Paying for an order by card; when it finally counts refused, `payment.answered` arrives here and the order goes to refused | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L38-L43]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L16-L21]] |

## Testing Strategy

- Refusal, another card, one charge, three tries and pieces back, a cancelled order not paid, and the 24-hour cancellation: #[[file:quillfern-dev18-jdkql/quillfern-shop//test/payment.test.ts#L22-L46]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//test/cancel-order.test.ts#L39-L48]].
- The sign-in return to the order page from the Pay again form: #[[file:quillfern-dev18-jdkql/quillfern-shop//test/pages.test.ts#L82-L86]].
- Not covered by a test: two Pay again requests at the same moment (the memory table has no lock), the `too_many_tries` answer, a card or an order of another customer on the Payment routes; check these by hand.