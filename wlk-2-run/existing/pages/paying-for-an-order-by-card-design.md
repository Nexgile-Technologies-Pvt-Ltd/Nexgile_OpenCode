---
inclusion: manual
kind: system-design
scope: feature
feature: paying-for-an-order-by-card
---

# Paying for an order by card design

## Overview

This is the design of the feature Paying for an order by card. It covers the checks and storage of a card in Payments, the charge when Orders confirms an order, the retries when Brackenpay is silent, the answer to Orders and the refund of a cancelled order that was charged in the meantime. It meets REQ-ORDER-PAY-001 to REQ-ORDER-PAY-007. It does not design the customer-facing retry form (on the design of Paying again after a refused card), the checkout page, refunds for returned goods or emails.

## Architecture

```mermaid
flowchart LR
  S[Shop checkout] -->|POST /cards| R[Payments routes]
  R -->|POST /cards| BP[Brackenpay]
  R --> CD[(cards table)]
  O[Orders] -->|order.confirmed| L[listenToOrders]
  L --> C[charge]
  C -->|POST /charges with reference order/try| BP
  C --> PT[(payments table)]
  C -->|payment.answered| O
  M[payments loop every 15 seconds] --> A[askAgain]
  A --> C
  O -->|payment.to-return| RF[refund of cancelled order]
  RF -->|POST /refunds| BP
```

The boxes are the shop checkout #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L30-L33]], the payment routes #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/routes.ts#L9-L33]], Brackenpay #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/brackenpay.ts#L21-L45]], the `cards` table #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L11-L11]], Orders #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L19-L19]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L10-L22]], `listenToOrders` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L46-L52]], `charge` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L21-L44]], the `payments` table #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L10-L10]], the ask-again loop #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/main.ts#L18-L21]] with `askAgain` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/ask-again.ts#L5-L7]], and the refund of a cancelled order #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/refunds.ts#L13-L19]].

## Components and Interfaces

### Card checks

#[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/card-check.ts#L10-L29]]. `isCardNumber` accepts 13 to 19 digits that pass the last-digit check (Luhn). `checkedCard` removes spaces and hyphens from the number (line 20), trims `expires` and `code`, and refuses with 400 `wrong_input`:
- "This is not the number of a card. Please check it." when the number fails (line 23);
- "Please enter the month and the year on the card, such as 08/29." when `expires` is not `MM/YY` with month 01 to 12 (lines 24-25);
- "This card has ended." when `Date.UTC(2000 + year, month, 1) <= now`, i.e. from 00:00 UTC on the first day of the month after the typed month and year (line 26);
- "The code on the card has three or four digits." when the code is not 3 or 4 digits (line 27).

### Payment routes

#[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/routes.ts#L9-L33]].

| Route | Who calls it | What it does |
| --- | --- | --- |
| `POST /cards` | the shop checkout and the pay again form | needs header `x-customer-id` (404 "We do not know this page." otherwise); checks the card, calls Brackenpay `keepCard`, stores a `Card` with a new id and returns `{ id, lastFour }` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/routes.ts#L17-L23]] |
| `GET /payments/:orderId` | no page of the shop calls it in the repository | returns `{ status, reason, triesLeft: 3 - tries, refunded }` to the customer of the payment; 404 "We do not know this payment." otherwise or when there is no payment #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/routes.ts#L24-L28]] |
| `POST /payments/:orderId/again` | the pay again form | belongs to the design of Paying again after a refused card #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/routes.ts#L29-L33]] |

### Brackenpay client

#[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/brackenpay.ts#L21-L45]]. It sends to `BRACKENPAY_URL` with header `authorization: Bearer <BRACKENPAY_KEY>` and a timeout of 10 seconds (`LONGEST_WAIT_MS`, line 21; the settings are read in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/main.ts#L12-L12]]). A network error or timeout, and any status of 500 or above, throws `NoAnswer` (lines 25-27). A status below 500 that is not ok is read as a refusal with the `reason` of the answer (lines 36-38); for `keepCard` such an answer becomes 400 "This is not the number of a card. Please check it." (lines 31-35). `refund` throws an `Error` when Brackenpay refuses the refund (lines 40-43).

### `charge`

#[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L21-L44]].

1. It reads the card of the payment from `cards`; when the card is missing it answers the refusal "We do not know this card any more" (lines 23 and 34).
2. It calls Brackenpay `charge` with reference `<orderId>/<tries>`, the token of the card and the amount of the payment (line 36). Brackenpay charges the same reference only once (interface comment #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/brackenpay.ts#L4-L9]]; ticket SHP-22 comment 1).
3. When Brackenpay answers, `answered` stores status `paid` or `refused`, the reason, `askAgainAt: null` and `askedAgain: 0`, and sends `payment.answered` with `{ orderId, paid, reason, triesLeft: 3 - tries }` (lines 29-32).
4. When Brackenpay raises `NoAnswer`, it looks at `ASK_AGAIN_AFTER = [1, 5, 15]` with the index `askedAgain` (lines 10, 40). When a minute value exists, it stores `status: 'waiting'`, `askAgainAt: now + minutes * MINUTE` and `askedAgain + 1` without changing `tries` (line 42). When the index is past the list (the third retry was silent too), it answers refused with "The card service did not answer" (line 41).

### `listenToOrders` and `askAgain`

`listenToOrders` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L46-L52]] listens to `order.confirmed` (`{ orderId, total, cardId }`, #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L17-L17]]). It returns when a payment already exists with a status other than `waiting` (line 49); otherwise it charges the existing waiting payment, or creates one with `id: orderId`, `customerId` from the card or `''`, `total`, `cardId`, `status: 'waiting'`, `tries: 1`, `reason: null`, `askAgainAt: null`, `askedAgain: 0`, `refunded: 0` and charges it (line 51).

`askAgain` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/ask-again.ts#L5-L7]] reads all payments with status `waiting`, keeps those with `askAgainAt` not null and `isPast(askAgainAt)` (true at or after the time, #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/clock.ts#L19-L19]]) and calls `charge` for each. The loop in `main` calls it and sleeps `MINUTE / 4`, i.e. 15 seconds #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/main.ts#L18-L21]]; an error is written to the error output as "asking Brackenpay again failed" and the loop goes on.

### The answer in Orders

`listenToPayments` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L10-L22]] listens to `payment.answered`. In `orders.change`, an order whose status is neither `confirmed` nor `refused` is returned unchanged (line 13). For a `paid` answer it moves the order to `paid` and clears `waitsUntil` (line 15); for a refused answer it moves the order to `refused` with the reason and sets `waitsUntil` to 24 hours after now if it was null (line 16). After the change it sends `payment.to-return` when the order is cancelled and the charge was paid (line 18), sends `order.paid` when the order is `paid` (line 19), and the refused branches are described on the design of Paying again after a refused card. The history entry is added by `moved` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L43-L45]].

### Refund of a cancelled order

#[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/refunds.ts#L13-L19]]. On `payment.to-return` it reads the payment and its card; when either is missing or `payment.refunded > 0`, it does nothing. Otherwise it asks Brackenpay to refund `payment.total` with reference `<orderId>/cancelled` and stores `refunded: payment.total`. The listener retries when it throws #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L29-L40]]. The same file also closes a refused payment when the order is cancelled #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/refunds.ts#L20-L22]] (rule REQ-ORDER-PAY-005).

## Data Models

### Card (`cards` table)

#[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/payment.ts#L3-L9]].

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string, new id | the card reference kept by Orders as `cardId` |
| `customerId` | string | the customer who stored the card |
| `token` | string | the token Brackenpay gave for the card; the number stays at Brackenpay |
| `lastFour` | string | the last four digits, returned to the shop page |

### Payment (`payments` table, id = order number)

#[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/payment.ts#L11-L26]].

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | the order number |
| `customerId` | string | the customer of the card, or `''` when the card was not found |
| `total` | integer cents | the amount charged |
| `cardId` | string | the card reference of the try |
| `status` | `waiting`, `paid`, `refused`, `closed` | `closed` means the order was cancelled before it was paid |
| `tries` | number | the number of the try; 1 on the first charge |
| `reason` | string or null | the reason of the last refusal or `null` |
| `askAgainAt` | ISO time or null | when Brackenpay is asked again after a silence |
| `askedAgain` | number | how often the try was asked again; index into `ASK_AGAIN_AFTER` |
| `refunded` | integer cents | the amount refunded to the card |

### Messages

| Message | Payload | Where |
| --- | --- | --- |
| `order.confirmed` | `{ orderId, total, cardId }` | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L17-L17]] |
| `payment.answered` | `{ orderId, paid, reason, triesLeft }` | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L18-L18]] |
| `payment.to-return` | `{ orderId }` | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L19-L20]] |
| `order.paid` | `{ orderId, email, lines }` | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L21-L21]] |

The tables `payments` and `cards` each hold `id text primary key`, `data jsonb` and `made_at` #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L10-L11]].

## What else changes this data

The `payments` table is also written by the pay again endpoint #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/pay-again.ts#L6-L18]] (described on the design of Paying again after a refused card) and by the refunds of returned goods #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/refunds.ts#L5-L12]] (described with returns). The `cards` table is written only by `POST /cards`. The developer seed tool writes one card and one paid payment for a seeded shipped order #[[file:quillfern-dev18-jdkql/quillfern-shop//tools/seed.ts#L38-L39]]; it is not a path of the shop. Brackenpay in development is a stand-in with four test cards #[[file:quillfern-dev18-jdkql/quillfern-shop//tools/made-up-brackenpay.ts#L1-L34]].

## Decisions

- The shop keeps only the token and last four digits, never the card number #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/payment.ts#L3-L9]]; handbook 09 says "We keep only the last four digits".
- A payment uses the order number as its id #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/payment.ts#L12-L13]], so one order has at most one payment; a repeated `order.confirmed` for a payment not in status `waiting` is ignored #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L48-L49]].
- Every retry of the same try sends the same reference `<orderId>/<tries>`; the reference was added to prevent a double charge when Brackenpay was slow (ticket SHP-22, comment 1), and the intervals 1, 5 and 15 minutes come from the same comment and handbook 09.
- The card is charged when the hall confirms the order, not when the parcel leaves the hall; handbook 10 says the opposite and the difference is flagged on the feature page.
- After the third silence the payment counts as refused with "The card service did not answer" #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L40-L41]]; no code asks Brackenpay to reverse a charge it could not tell the shop about (recorded as a promise with no code, handbook 09).

## Error Handling

| Situation | What happens | Where |
| --- | --- | --- |
| card number, expiry or code wrong | 400 `wrong_input` with the message named above | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/card-check.ts#L19-L29]] |
| `POST /cards` without `x-customer-id` | 404 "We do not know this page." | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/routes.ts#L9-L18]] |
| Brackenpay refuses storing a card (below 500) | 400 "This is not the number of a card. Please check it."; no card stored | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/brackenpay.ts#L31-L35]] |
| Brackenpay silent or 5xx while storing a card | 500 `broken` "Something went wrong on our side. Please try again."; no card stored | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/brackenpay.ts#L25-L27]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L34-L37]] |
| card of a payment not found | refused with "We do not know this card any more" | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L34-L34]] |
| Brackenpay silent on a charge | status `waiting`, asked again after 1, 5 and 15 minutes; then refused with "The card service did not answer" | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L10-L10]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L38-L43]] |
| Brackenpay refuses a charge (below 500) | refused at once with the `reason` of Brackenpay | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/brackenpay.ts#L36-L38]] |
| repeated `order.confirmed` for a payment not waiting | ignored, no new charge | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L48-L49]] |
| `payment.to-return` for a payment already refunded | nothing refunded | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/refunds.ts#L13-L19]] |
| refund refused by Brackenpay | `Error` thrown; the queue listener tries the message again with a growing wait | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/brackenpay.ts#L40-L43]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L29-L40]] |

## Testing Strategy

- Card checks: #[[file:quillfern-dev18-jdkql/quillfern-shop//test/payment.test.ts#L64-L70]].
- Refusal, pay again and one charge, three tries and stock back, a cancelled order, and the silent Brackenpay with 1, 5 and 15 minutes: #[[file:quillfern-dev18-jdkql/quillfern-shop//test/payment.test.ts#L22-L61]].
- An order from basket to paid, with the charge reference `<orderId>/1` and the amount of the order: #[[file:quillfern-dev18-jdkql/quillfern-shop//test/order.test.ts#L4-L17]].
- The tests use the made-up Brackenpay of #[[file:quillfern-dev18-jdkql/quillfern-shop//tools/made-up-brackenpay.ts#L1-L34]]. Not covered by a test: the 10-second timeout, a 5xx answer, a 4xx refusal while storing a card, a refund of a cancelled order after a late paid answer, and the lock of one payment for two answers; check these by hand.