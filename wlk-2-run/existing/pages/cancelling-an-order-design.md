---
inclusion: manual
kind: system-design
scope: feature
feature: cancelling-an-order
---

# Cancelling an order design

This is the design of the feature Cancelling an order. A customer cancels an order in the shop; the orders service changes the order, sends the cancellation message to the accounts service and releases the pieces through the catalogue; the payments service closes a refused payment or refunds a payment that succeeded after the cancellation. Emails are written by the accounts service as described on Emails about orders; the cancellation after three refusals or 24 hours is on Paying again after a refused card, and the cancellation for a sold-out product is on Orders being checked and confirmed.

## Overview

The feature meets AC-TRACK-CANC-001.1 to AC-TRACK-CANC-001.14, AC-TRACK-CANC-002.1 to AC-TRACK-CANC-002.7 and REQ-TRACK-CANC-003. The shop button and form are in #[[file:apps/shop-web/src/pages/order.ts]] lines 20-32 and 57-60; the route is #[[file:apps/shop-web/src/routes.ts]] line 46. The orders service holds the rules in #[[file:services/orders/src/cancel-order.ts]], reached through #[[file:services/orders/src/routes.ts]] lines 49-51 after the owner check of #[[file:services/orders/src/who-asks.ts]] lines 17-20. The stock release is handled by #[[file:services/catalogue/src/stock-question.ts]] line 12 and #[[file:services/catalogue/src/stock.ts]] lines 44-52; the money is handled by #[[file:services/payments/src/refunds.ts]] lines 13-22 together with #[[file:services/orders/src/payment-answer.ts]] line 18.

## Architecture

The shop sends the cancellation to the orders service; the orders service changes the order and sends messages through the queue; the accounts service writes the email, the catalogue puts the pieces back and the payments service closes or refunds a payment. A payment answer that arrives for an order cancelled in the meantime sends payment.to-return.

```mermaid
flowchart LR
  B["Customer browser"] --> S["Shop: Cancel the order"]
  S -->|"POST /orders/:id/cancel"| O["Orders service: cancelOrder"]
  O --> P[("PostgreSQL: orders")]
  O -->|"order.cancelled"| Q["Queue"]
  O -->|"stock.to-release"| Q
  Q --> M["Accounts: cancellation email"]
  Q --> C["Catalogue: put pieces back"]
  Q --> Y["Payments: close refused payment"]
  O2["Orders: payment answer"] -->|"payment.to-return"| Q
  Q --> R["Payments: refund the card"]
```

The boxes are the customer browser, the shop's Cancel the order form, the orders service's `cancelOrder`, the PostgreSQL table orders, the Queue, the accounts service that writes the cancellation email, the catalogue that puts the pieces back, the payments service that closes a refused payment, the orders service's listener for payment answers and the payments service that refunds the card. The messages and their listeners are declared in #[[file:packages/common/src/events.ts]] lines 15, 20, 22, 34, 38 and 40.

## Components and Interfaces

- **Cancel button and form** — #[[file:apps/shop-web/src/pages/order.ts]]: `whatCanBeDone` (lines 20-32) shows the button "Cancel the order" for the statuses submitted, checking and refused and for no other status; the form has only the button (line 22). `cancel` (lines 57-60) requires a signed-in customer, sends `POST /orders/:id/cancel` with the header x-customer-id and answers 303 to the page of the order with the message "Your order is cancelled.". It meets AC-TRACK-CANC-001.1 to AC-TRACK-CANC-001.3 and AC-TRACK-CANC-001.10.
- **Shop route** — #[[file:apps/shop-web/src/routes.ts]] line 46 and the refusal handling of `backWith` (lines 17-20) and line 32. A refused cancellation goes back to the page the form came from with the refusal message as the query value `message`. It meets AC-TRACK-CANC-001.9 and AC-TRACK-CANC-001.12.
- **Orders route** — #[[file:services/orders/src/routes.ts]] lines 49-51. It takes the order through `ownOrder` and calls `cancelOrder(deps, id, 'Cancelled by the customer')`. It meets AC-TRACK-CANC-001.5 (the reason), AC-TRACK-CANC-001.11 and AC-TRACK-CANC-001.14.
- **cancelOrder** — #[[file:services/orders/src/cancel-order.ts]] lines 7-22. `CHARGED` is `['confirmed', 'paid', 'shipped']` (line 7). Inside `orders.change` (one record at a time, #[[file:packages/common/src/table.ts]] lines 13-14) it throws `Refused('already_paid', ...)` with status 409 for a charged status (line 14); for any other status it writes status cancelled, a history entry through `moved` with the time, the status and the given reason, and `waitsUntil: null` (line 15); an order already cancelled is returned unchanged (lines 15 and 17) and stops there, so no message is sent again. Otherwise, if the previous status was refused it sends `stock.to-release` (line 19) and it sends `order.cancelled` with order id, email, reason and lines (line 20). It meets AC-TRACK-CANC-001.4 to AC-TRACK-CANC-001.8, AC-TRACK-CANC-001.14 and AC-TRACK-CANC-002.1.
- **Order history** — #[[file:services/orders/src/order.ts]] lines 43-45: `moved` appends `{ at: at.toISOString(), status, why }` to `history`. It meets AC-TRACK-CANC-001.5 and REQ-TRACK-CANC-003.
- **Stock release while the hall counts** — #[[file:services/orders/src/stock-answer.ts]] lines 7-22. On `stock.answered`, if the order was cancelled in the meantime and nothing was missing, the orders service sends `stock.to-release` (line 18); a confirmed order sends `order.confirmed` instead (line 19). It meets AC-TRACK-CANC-002.2 and AC-TRACK-CANC-001.13.
- **Stock release** — #[[file:services/catalogue/src/stock-question.ts]] line 12 listens to `stock.to-release` and calls `giveBack` in #[[file:services/catalogue/src/stock.ts]] lines 44-52, which adds the pieces of that order back to `pieces` and removes the order from `takenBy`. It meets AC-TRACK-CANC-002.3.
- **Payment after cancellation** — #[[file:services/orders/src/payment-answer.ts]] lines 10-23: a `payment.answered` with paid true changes nothing on a cancelled order (line 13 keeps any status other than confirmed or refused as it is), then line 18 sends `payment.to-return` because the order is cancelled. #[[file:services/payments/src/refunds.ts]] lines 13-18 refunds the whole `payment.total` to the card of the payment once and sets `refunded` to the total; line 16 stops when the payment is missing, the card is missing or `refunded > 0`. It meets AC-TRACK-CANC-002.5 and AC-TRACK-CANC-002.6.
- **Cancelled orders stop being payable** — #[[file:services/payments/src/refunds.ts]] lines 20-21 set a payment in status refused to closed on `order.cancelled`. The pay-again endpoint refuses a closed payment as described on Paying again after a refused card. It meets AC-TRACK-CANC-002.7.
- **Email and reason shown** — #[[file:services/accounts/src/messages/on-events.ts]] line 8 writes the email from `order.cancelled`; #[[file:services/accounts/src/messages/texts.ts]] line 11 puts the reason into the subject and text. The page of the order prints `h.why` in brackets after the state at #[[file:apps/shop-web/src/pages/order.ts]] line 43. It meets REQ-TRACK-CANC-003.

## Data Models

- **Order** — #[[file:services/orders/src/order.ts]] lines 21-41. This feature writes `status` (to `cancelled`), `history` (adds an entry with `at`, `status` and `why`, the reason "Cancelled by the customer") and `waitsUntil` (set to null).
- **Message order.cancelled** — #[[file:packages/common/src/events.ts]] line 22: `{ orderId: string; email: string; reason: string; lines: OrderedLine[] }`. Listened to by `messages` and `payments` (line 40).
- **Message stock.to-release** — #[[file:packages/common/src/events.ts]] line 15: `{ orderId: string; lines: OrderedLine[] }`. Listened to by `stock` (line 34).
- **Message payment.to-return** — #[[file:packages/common/src/events.ts]] line 20: `{ orderId: string }`. Listened to by `payments` (line 38).
- **Payment** — #[[file:services/payments/src/payment.ts]] (fields `status`, `refunded`, `total`, `cardId`, `tries`). This feature sets `status` to `closed` for a refused payment (refunds.ts line 21) and sets `refunded` to `total` after a full refund (line 18).
- **Stock** — #[[file:services/catalogue/src/stock.ts]] lines 4-9: `pieces` and `takenBy` (a map of order id to the pieces it took). `giveBack` adds back the entry of that order and removes it from `takenBy` (lines 45-52).
- **Voucher** — #[[file:services/basket/src/vouchers.ts]] lines 6-15: `usedBy` lists the customers who used the voucher. `markUsed` adds the customer when the order is placed (#[[file:services/basket/src/routes.ts]] line 52); no cancellation code removes the customer, so the entry stays (AC-TRACK-CANC-002.4).

### What else changes this data

The code graph has no nodes for the tables: calls with the names `orders`, `stock`, `payments` and `vouchers` returned only type definitions and route dependencies, and no callers for `vouchers`. The list below was looked for by searching the code for the table names.

- **orders**: placed by #[[file:services/orders/src/place-order.ts]] line 46; changed by #[[file:services/orders/src/cancel-order.ts]] lines 12-16, #[[file:services/orders/src/change-address.ts]] lines 9-13, #[[file:services/orders/src/payment-answer.ts]] lines 12-17, #[[file:services/orders/src/stock-answer.ts]] lines 10-16, #[[file:services/orders/src/ship-order.ts]] lines 11-17 and #[[file:services/orders/src/worker.ts]] lines 14-17; sample orders are written by #[[file:tools/seed.ts]] line 37. The worker and the payment answer also cancel an order (through `cancelOrder`) with their own reasons, which is behaviour of Paying again after a refused card; the stock answer cancels it for a sold-out product, which is behaviour of Orders being checked and confirmed. None of them cancels an order for a customer's own request, and the refusal of a charged order is in `cancelOrder` so it holds for every caller.
- **stock**: changed only by #[[file:services/catalogue/src/stock.ts]] through its three writers `setPieces` (line 22), `takeForOrder` (line 31) and `giveBack` (line 47). They are called by the stock listeners of #[[file:services/catalogue/src/stock-question.ts]] (lines 9, 12 and 18) and by the desk stock route in #[[file:services/catalogue/src/routes.ts]] line 37. A desk count replaces `pieces` and leaves `takenBy` as it is; the cancellation release finds the entry of its own order in `takenBy`.
- **payments**: changed by #[[file:services/payments/src/charge-order.ts]] line 26, #[[file:services/payments/src/pay-again.ts]] line 10 and #[[file:services/payments/src/refunds.ts]] lines 10, 18 and 21. The cancellation only closes a refused payment and marks a completed refund; it does not start a charge.
- **vouchers**: changed only by `markUsed` in #[[file:services/basket/src/vouchers.ts]] lines 35-38, called from #[[file:services/basket/src/routes.ts]] line 52 when the basket is ordered. Nothing on a cancellation touches the table.
- **messages**: written by the accounts outbox from the listeners of #[[file:services/accounts/src/messages/on-events.ts]]; the cancellation email is one of them (line 8). Its rules stand on Emails about orders.

## Error Handling

| Condition | What the person or caller sees | Criterion |
| --- | --- | --- |
| Order in status confirmed, paid or shipped | 409, code already_paid, message "This order is paid and can no longer be cancelled. When it has arrived, you can send back everything but live plants." | AC-TRACK-CANC-001.8 |
| Refused form in the shop | 303 back to the page the form came from with the refusal message as `message` | AC-TRACK-CANC-001.9 |
| Not signed in | 303 to the sign-in page with the message "Please sign in first." and the order page as the way back | AC-TRACK-CANC-001.10 |
| Another customer's order, unknown order, or no customer id (the desk) | 404 "We do not know this order.", nothing changed | AC-TRACK-CANC-001.11 |
| Orders service silent for 10 seconds or failing | back to the form's page with "A part of the shop (orders) does not answer at the moment. Please try again in a minute." | AC-TRACK-CANC-001.12 |
| Second cancellation of an already cancelled order | the order unchanged and no second message | AC-TRACK-CANC-001.7 |
| Payment already refunded | no second refund (refunds.ts line 16) | AC-TRACK-CANC-002.6 |

## Testing Strategy

The repository holds these tests; none was run while writing this design.

- #[[file:test/cancel-order.test.ts]] test "an order is cancelled in time, and a second time changes nothing" (lines 6-16) checks the cancellation, the single message and that no money was charged (AC-TRACK-CANC-001.4, AC-TRACK-CANC-001.7, AC-TRACK-CANC-001.13, AC-TRACK-CANC-001.14).
- #[[file:test/cancel-order.test.ts]] test "a paid order is not cancelled" (lines 18-24) checks the refusal already_paid (AC-TRACK-CANC-001.8).
- #[[file:test/cancel-order.test.ts]] test "a cancellation while the hall counts gives the pieces back" (lines 26-37) checks the release through stock.answered and the stock count of 10 (AC-TRACK-CANC-002.2, AC-TRACK-CANC-002.3, AC-TRACK-CANC-001.13).
- #[[file:test/cancel-order.test.ts]] test "an order that nobody pays ends after 24 hours, and its pieces come back" (lines 39-49) belongs to Paying again after a refused card.
- #[[file:test/pages.test.ts]] test "from the first page to the order, and what the desk sees of it" (lines 42-43) checks the message "Your order is cancelled." and the desk seeing "Cancelled by the customer" (AC-TRACK-CANC-001.3, AC-TRACK-CANC-001.5).
- #[[file:test/pages.test.ts]] test "whose session ended comes back to the order, not to its form" (lines 82-86) checks the sign-in way back (AC-TRACK-CANC-001.10).
- #[[file:test/order.test.ts]] test "somebody else sees the order as if it did not exist" (lines 49-56) checks the desk refusal of a cancellation (AC-TRACK-CANC-001.11).
- #[[file:test/payment.test.ts]] test "a cancelled order is not paid any more" (lines 42-47) checks that paying again after a cancellation is refused order_cancelled (AC-TRACK-CANC-002.7).

Checked by hand in the design: the race in which a payment succeeds after the cancellation has no test; it rests on #[[file:services/orders/src/payment-answer.ts]] line 18 and #[[file:services/payments/src/refunds.ts]] lines 13-18.

## Decisions

- A cancellation is accepted only before the card is charged: the charged statuses confirmed, paid and shipped are refused. Reason: ticket SHP-18, comment of 20 May 2025, "For now the button is there only until the card is charged."; the handbook says until shipped, which stands as a flagged difference on the feature page.
- Cancelling twice changes nothing and sends one message. Reason: the comment in #[[file:services/orders/src/cancel-order.ts]] line 9 and the return before the messages at line 17.
- The reason of a customer's cancellation is "Cancelled by the customer". Reason: the fixed text passed by the route in #[[file:services/orders/src/routes.ts]] line 51.
- Pieces come back when the order is refused (direct message) and while the hall counts through the hall's answer; a submitted order holds none. Reason: the comment at #[[file:services/orders/src/cancel-order.ts]] line 18 and #[[file:services/orders/src/stock-answer.ts]] line 18.
- A payment that succeeds after the cancellation is refunded in full once. Reason not known beyond the code: #[[file:services/payments/src/refunds.ts]] lines 13-18 and #[[file:services/orders/src/payment-answer.ts]] line 18; the feature page asks about this behaviour.
- A voucher used on a cancelled order stays used. Reason not known beyond the code: the voucher is marked used at placing (#[[file:services/basket/src/routes.ts]] line 52) and nothing removes it; the feature page asks whether it should come back.
- The emails about a cancellation are described on Emails about orders; this design names only the message that starts them.