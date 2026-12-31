---
inclusion: manual
kind: system-design
scope: feature
feature: getting-a-refund
---

# Getting a refund design

This is the design of the feature page Getting a refund.

## Overview

Getting a refund starts when a return is marked arrived in the Orders service and the event `return.arrived` reaches the Payments service, and it also covers the full refund of an order that was cancelled while its card was being charged. The amount of a return is computed once in the Orders service when the customer announces the return; the Payments service sends that stored amount to the card through Brackenpay, adds it to the payment's refunded total and announces `return.refunded`. The page meets REQ-RET-000-REFD-001 (amount), REQ-RET-REFD-002 (refund on arrival), REQ-RET-REFD-003 (cancelled order) and the rules REQ-RET-REFD-004 and REQ-RET-REFD-005. The return record and statuses stand on [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds); the desk press on [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk); the refund email on [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders); the stock on [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).

## Architecture

```mermaid
flowchart LR
  Desk["Desk parcel here press"] --> Orders["Orders service returns"]
  Orders -->|"return.arrived"| Queue["Queue"]
  Queue --> Payments["Payments service refunds"]
  Payments -->|"POST /refunds"| Brackenpay["Brackenpay"]
  Payments -->|"return.refunded"| Queue
  Queue --> Orders
  Queue --> Messages["Accounts messages"]
```

Each box is a part or store named in the system map: the desk page in Desk, the Orders service, the Queue, the Payments service, Brackenpay, and the Accounts messages listener. The Orders service ships the event `return.arrived` with the stored amount; the Payments service is the only caller of Brackenpay's `/refunds` route (#[[file:services/payments/src/brackenpay.ts]] lines 40-43).

## Modules and Files

- #[[file:services/orders/src/refund-amount.ts]]: `refundFor(order, lines)` computes the cents to refund (lines 4-9). It is called only from `announceReturn` in #[[file:services/orders/src/returns.ts]] line 53.
- #[[file:services/payments/src/refunds.ts]]: `listenToRefundReasons` registers three listeners: `return.arrived` (refund a returned parcel, lines 5-12), `payment.to-return` (refund a cancelled order that was charged, lines 13-19) and `order.cancelled` (close a refused payment, lines 20-22; its rule is on [Paying again after a refused card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-again-after-a-refused-card)).
- #[[file:services/payments/src/brackenpay.ts]]: the HTTP client for Brackenpay with a 10-second timeout (line 21 and lines 24-29) and the refund call (lines 40-43). `Charge` carries the reference whose repeat is charged once (lines 4-9).
- #[[file:services/orders/src/payment-answer.ts]]: on `payment.answered` with `paid` true for an order whose status is cancelled, sends `payment.to-return` (lines 11-18).
- #[[file:services/payments/src/charge-order.ts]]: creates the payment with the order total from `order.confirmed` (lines 47-52) and charges it (line 36).
- #[[file:services/payments/src/pay-again.ts]]: replaces the payment's `cardId` when the customer pays again (line 16).
- #[[file:services/payments/src/payment.ts]]: `Card` keeps a token and last four digits, not the card number (lines 3-9); `Payment` holds `total` and `refunded` (lines 11-26).
- #[[file:packages/common/src/valkey-queue.ts]]: retry loop for a failed message: starts at 1 second, doubles up to 60 seconds (lines 29-39); a message must stand being handled twice (lines 7-10).
- #[[file:packages/common/src/events.ts]]: `payment.to-return`, `return.arrived`, `return.refunded` and their listeners (lines 19-26, 38, 43-44).
- **Folders** #[[folder:services/payments/src]] and #[[folder:services/orders/src]].
- The email on `return.refunded` is in #[[file:services/accounts/src/messages/on-events.ts]] line 11 and #[[file:services/accounts/src/messages/texts.ts]] line 17; its text is described on [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).

## Interfaces

| What | Who uses it | Where |
| --- | --- | --- |
| `refundFor(order, lines)` | Orders `announceReturn` | #[[file:services/orders/src/refund-amount.ts]] lines 5-9 |
| Event `return.arrived` | Payments service (and Catalogue stock) | #[[file:packages/common/src/events.ts]] lines 25 and 43 |
| Event `return.refunded` | Orders service (status) and Accounts messages | #[[file:packages/common/src/events.ts]] lines 26 and 44 |
| Event `payment.to-return` | Payments service | #[[file:packages/common/src/events.ts]] lines 20 and 38 |
| `POST /refunds` at Brackenpay | Payments service | #[[file:services/payments/src/brackenpay.ts]] lines 40-43 |

- `refundFor` takes `{ goods, voucher }` from the order and the returned lines `{ price, quantity }` and returns `Cents`.
- On `return.arrived` the Payments service reads `returnId`, `orderId`, `amount` and `email`; it reads the payment by order number and the card by `payment.cardId`; it calls `brackenpay.refund({ reference: returnId, token: card.token, amount })`; adds `amount` to `payment.refunded`; and sends `return.refunded { returnId, orderId, amount, email }`.
- On `payment.to-return` the Payments service reads the payment and card; when both exist and `payment.refunded` is 0 it calls `brackenpay.refund({ reference: `${orderId}/cancelled`, token: card.token, amount: payment.total })`, then sets `payment.refunded = payment.total`. It sends no event.
- `POST /refunds` posts JSON `{ reference, token, amount }` with the bearer key from the settings and a 10-second timeout.

## Data Models

**Return amount** (Orders): a `Cents` number stored on the `Return` in the `returns` table (#[[file:services/orders/src/returns.ts]] line 53; #[[file:db/001-tables.sql]] line 7). `Cents` is a whole number of cents (#[[file:packages/common/src/money.ts]] lines 1-2).

**Payment** (#[[file:services/payments/src/payment.ts]] lines 11-26), stored as one document per order in the `payments` table (#[[file:db/001-tables.sql]] line 10):

| Field | Type | Use in this feature |
| --- | --- | --- |
| `id` | string | The order number |
| `total` | Cents | The amount charged; the cancelled-order refund returns it in full |
| `cardId` | string | Points to the card stored in `cards`; changed when the customer pays again |
| `refunded` | Cents | Sum of refunds; starts at 0 |
| `status` | `waiting`, `paid`, `refused`, `closed` | Used by the guard of the cancelled-order refund (`refunded > 0`) and the closed state of `order.cancelled` |

**Card** (#[[file:services/payments/src/payment.ts]] lines 3-9): `id`, `customerId`, `token`, `lastFour`; the card number is at Brackenpay.

**Event payloads** (#[[file:packages/common/src/events.ts]]): `return.arrived` has `{ returnId, orderId, amount, lines, isDamaged, email }`; `return.refunded` has `{ returnId, orderId, amount, email }`; `payment.to-return` has `{ orderId }`.

### What else changes this data

The `payments` table is registered only in #[[file:services/payments/src/main.ts]] line 12. It is written by the Payments service (#[[file:services/payments/src/charge-order.ts]], #[[file:services/payments/src/pay-again.ts]] and #[[file:services/payments/src/refunds.ts]]) and filled for the demo order by the developer seed tool #[[file:tools/seed.ts]] line 39. The `cards` table is written by the Payments service route `POST /cards` (#[[file:services/payments/src/routes.ts]] lines 15-21). The `returns` table is written only by the Orders service (see [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds)). No job or other service writes these records.

## Algorithms and Logic

1. **Amount of a return** (`refundFor`, #[[file:services/orders/src/refund-amount.ts]] lines 5-9).
   - `goods = sum(price * quantity)` over the returned lines (line 6), in whole cents (AC-RET-REFD-001.1).
   - When there is no voucher or `order.goods` is 0, the amount is `goods` (line 7) (AC-RET-REFD-001.2 and .3).
   - Otherwise the amount is `Math.floor((goods * (order.goods - order.voucher.worth)) / order.goods)` (line 8): the returned goods keep the same share of the voucher as all goods of the order, rounded down (AC-RET-REFD-001.4, .5, .6). With `voucher.worth` equal to `order.goods` the factor is 0.
   - No delivery field is passed to or used by the function; `refundFor` takes only `goods` and `voucher` from the order (line 5) (AC-RET-REFD-001.7).
   - The amount is stored on the return at announcement (#[[file:services/orders/src/returns.ts]] line 53); later the event carries `arrived.amount` (returns.ts line 65) and the Payments service passes the received `amount` straight to `brackenpay.refund` without calling `refundFor` (#[[file:services/payments/src/refunds.ts]] lines 5 and 9) (AC-RET-REFD-001.8).
2. **Refund on arrival** (#[[file:services/payments/src/refunds.ts]] lines 5-12). Find the payment by the order number and the card by `payment.cardId` (lines 6-7); if either is missing throw `there is no payment for <order>` (line 8). Call `brackenpay.refund({ reference: returnId, token: card.token, amount })` (line 9); add the amount to `payment.refunded` (line 10); send `return.refunded` (line 11). The Orders listener sets the return's status to `refunded` (#[[file:services/orders/src/returns.ts]] lines 69-71) (AC-RET-REFD-002.1 to .5).
3. **Card that paid.** The refund uses the card currently stored on the payment (`payment.cardId`, then `card.token`), and `payAgain` replaces `cardId` with the new card when the customer pays again (#[[file:services/payments/src/pay-again.ts]] line 16; refunds.ts lines 6-9) (AC-RET-REFD-002.6). The card number is never stored locally; only the token is sent (#[[file:services/payments/src/payment.ts]] lines 3-9) (REQ-RET-REFD-004).
4. **Several returns of one order.** Each return sends its own `return.arrived` with its own `returnId` and amount. `payments.change` runs in a transaction that locks the row (`select … for update`, #[[file:packages/common/src/postgres-table.ts]] lines 16-22) and adds `amount` to the current `refunded` (refunds.ts line 10), so two refunds add up (AC-RET-REFD-002.7).
5. **Retries and references.** Any error thrown in a listener (missing payment or card, Brackenpay timeout or refusal) leaves the message in the queue's doing list and the listener retries it with a wait starting at 1 second and doubling to 60 seconds (#[[file:packages/common/src/valkey-queue.ts]] lines 29-39) (AC-RET-REFD-002.8 to .10). `brackenpay.post` aborts after 10 seconds (`LONGEST_WAIT_MS = 10_000`, #[[file:services/payments/src/brackenpay.ts]] lines 21, 25-26); a status of 500 or more throws `NoAnswer` (line 27); a non-ok answer to `/refunds` throws `Brackenpay refused the refund <reference>` (lines 40-42). The reference for a returned parcel is the return number (refunds.ts line 9; Brackenpay's `Charge` contract says the same reference twice is charged once, brackenpay.ts lines 4-9) (AC-RET-REFD-002.11). Because the work must stand being done twice (valkey-queue.ts lines 7-10) and line 10 adds without checking whether this return was already refunded, a second handling of the same `return.arrived` adds the amount to `payment.refunded` again while Brackenpay keeps one refund under the same reference (AC-RET-REFD-002.12).
6. **Cancelled order that was charged.** On `payment.answered` the Orders service updates only orders in status `confirmed` or `refused` (#[[file:services/orders/src/payment-answer.ts]] lines 12-17); when `paid` is true and the order's status is `cancelled`, it sends `payment.to-return` (line 18) (AC-RET-REFD-003.1 and .2). The Payments listener looks up the payment and card (refunds.ts lines 14-15); it returns without doing anything when either is missing or `payment.refunded > 0` (line 16) (AC-RET-REFD-003.6); otherwise it refunds `payment.total` with reference `${orderId}/cancelled` (line 17) and sets `payment.refunded = payment.total` (line 18) (AC-RET-REFD-003.3 to .5). A second event finds `payment.refunded > 0` and sends nothing (AC-RET-REFD-003.7). The listener sends no event, so no email goes out (AC-RET-REFD-003.8, concluded). `payment.total` is the order total carried by `order.confirmed` (#[[file:services/orders/src/stock-answer.ts]] line 19; #[[file:services/payments/src/charge-order.ts]] line 51) (REQ-RET-REFD-005).
7. **Closed refused payment.** On `order.cancelled` the Payments service changes a payment in status `refused` to `closed` (refunds.ts lines 20-22). This stops a later pay-again attempt; its rule stands on [Paying again after a refused card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-again-after-a-refused-card).

## Error Handling

| Failure | What happens | Where |
| --- | --- | --- |
| Payment or card missing on `return.arrived` | throws `Error("there is no payment for <order>")`; no refund, no `return.refunded`; queue retries | #[[file:services/payments/src/refunds.ts]] line 8 |
| Brackenpay slower than 10 s | `AbortSignal.timeout(10_000)` rejects, `post` throws `NoAnswer`; queue retries | #[[file:services/payments/src/brackenpay.ts]] lines 21, 25-26 |
| Brackenpay status 500 or more | `NoAnswer`; queue retries | brackenpay.ts line 27 |
| Brackenpay refuses `/refunds` | throws `Error("Brackenpay refused the refund <reference>")`; queue retries | brackenpay.ts lines 40-42 |
| Queue retry | message stays until it succeeds; wait 1 s, 2 s, 4 s … up to 60 s | #[[file:packages/common/src/valkey-queue.ts]] lines 29-39 |
| Payment or card missing on `payment.to-return` | returns silently; no refund and no event | refunds.ts lines 14-16 |
| Payment already refunded on `payment.to-return` | returns silently; no second refund | refunds.ts line 16 |

The shop page shows the return's phrase "your money is on its way" once the Orders listener sets status `refunded` (#[[file:apps/shop-web/src/pages/order.ts]] line 16). The refund email on `return.refunded` is described on [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).

What is only on paper: the refunds handbook says the customer's bank needs up to five working days until the money can be seen; no code shows or sends that waiting time. The handbook also promises an email stating the amount for a returned parcel, which the Accounts service sends; no email is sent for a cancelled-order refund.

## Testing Strategy

- #[[file:test/returns.test.ts]] lines 18-30 prove that after the desk marks the parcel here, Brackenpay receives the refund of 28.40 € for the return, the payment status becomes `refunded` and the return shows `refunded` (lines 25-26).
- #[[file:test/returns.test.ts]] lines 48-56 prove the refund of a damaged return and the email text with the amount (line 55).
- #[[file:test/returns.test.ts]] lines 58-61 prove the voucher share and the no-voucher amount (`899` and `1 998` cents).
- #[[file:test/payment.test.ts]] lines 42-47 prove that a cancelled order cannot be paid again (`order_cancelled`), the state that sends `payment.to-return`.
- No test covers the cancelled-order full refund itself (`payment.to-return`), the queue retry, the Brackenpay timeout or a second handling of `return.arrived`; these are read from the code above.
- No test is switched off in the test folder.

## How this design meets the criteria

| Criterion | Where met |
| --- | --- |
| AC-RET-REFD-001.1 | `refundFor` sum, #[[file:services/orders/src/refund-amount.ts]] line 6; stored returns.ts line 53; test returns.test.ts line 22 |
| AC-RET-REFD-001.2 | `refund-amount.ts` line 7; test returns.test.ts line 60 |
| AC-RET-REFD-001.3 | `refund-amount.ts` line 7 (`order.goods === 0`) |
| AC-RET-REFD-001.4 | `refund-amount.ts` line 8; test returns.test.ts line 59 |
| AC-RET-REFD-001.5 | `Math.floor` refund-amount.ts line 8; test returns.test.ts lines 58-61 |
| AC-RET-REFD-001.6 | Factor `order.goods - order.voucher.worth` is 0 in line 8 |
| AC-RET-REFD-001.7 | `refundFor` takes only `goods` and `voucher` and sums lines only, lines 5-8 |
| AC-RET-001.REFD-001.8 | Stored amount returns.ts line 53, event line 65, listener #[[file:services/payments/src/refunds.ts]] lines 5 and 9 |
| AC-RET-REFD-002.1 | `refunds.ts` lines 5-7 |
| AC-RET-REFD-002.2 | `refunds.ts` line 9; #[[file:services/payments/src/brackenpay.ts]] lines 40-41 |
| AC-RET-REFD-002.3 | `refunds.ts` line 10 |
| AC-RET-REFD-002.4 | `refunds.ts` line 11; #[[file:packages/common/src/events.ts]] line 26 |
| AC-RET-REFD-002.5 | #[[file:services/orders/src/returns.ts]] lines 69-71; test returns.test.ts line 26 |
| AC-RET-REFD-002.6 | `refunds.ts` lines 6-9; #[[file:services/payments/src/pay-again.ts]] line 16 |
| AC-RET-REFD-002.7 | `refunds.ts` line 10; #[[file:packages/common/src/postgres-table.ts]] lines 16-22 |
| AC-RET-REFD-002.8 | `refunds.ts` lines 8-11; #[[file:packages/common/src/valkey-queue.ts]] lines 29-38 |
| AC-RET-REFD-002.9 | `brackenpay.ts` lines 21, 25-26; valkey-queue.ts lines 30-38 |
| AC-RET-REFD-002.10 | `brackenpay.ts` lines 40-42; valkey-queue.ts lines 30-38 |
| AC-RET-REFD-002.11 | `refunds.ts` line 9; `brackenpay.ts` lines 4-9 |
| AC-RET-REFD-002.12 | `refunds.ts` line 10; valkey-queue.ts lines 7-10 |
| AC-RET-REFD-003.1 | #[[file:services/orders/src/payment-answer.ts]] lines 11-18 |
| AC-RET-REFD-003.2 | `payment-answer.ts` line 18 (`paid &&`) |
| AC-RET-REFD-003.3 | `refunds.ts` lines 13-15 |
| AC-RET-REFD-003.4 | `refunds.ts` lines 16-17 |
| AC-RET-REFD-003.5 | `refunds.ts` line 18 |
| AC-RET-REFD-003.6 | `refunds.ts` lines 14-16 |
| AC-RET-REFD-003.7 | `refunds.ts` lines 16-18 |
| AC-RET-REFD-003.8 | No event or email from the `payment.to-return` listener, lines 13-19, concluded |
| REQ-RET-REFD-004 | #[[file:services/payments/src/payment.ts]] lines 3-9; `refunds.ts` line 9 |
| REQ-RET-REFD-005 | `refunds.ts` line 17; #[[file:services/payments/src/charge-order.ts]] line 36; #[[file:services/orders/src/stock-answer.ts]] line 19 |