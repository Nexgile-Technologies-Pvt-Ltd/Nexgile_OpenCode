---
inclusion: manual
kind: system-design
scope: feature
feature: emails-about-orders
---

# Emails about orders design

## Overview

This design covers the feature page Emails about orders: the five messages the accounts service writes to a customer on order events, the outbox and the `messages` table that keep them, and the desk's Messages page that reads them. It meets REQ-UPD-001 to REQ-UPD-005 (criteria AC-UPD-001.1 to AC-UPD-005.3) and the rules REQ-UPD-006 and REQ-UPD-007. It does not design what decides the state of an order or the reason of a refusal, the refunds themselves, the reset email, or the message to the desk about a grower.

## Architecture

```mermaid
flowchart LR
  Orders["Orders (services/orders)"] -->|"order.placed, order.cancelled, order.refused, order.shipped"| Accounts["Accounts (services/accounts)"]
  Payments["Payments (services/payments)"] -->|"return.refunded"| Accounts
  Accounts -->|"outbox.send"| Messages["Table messages"]
  Desk["Desk (apps/desk)"] -->|"GET /messages?to=..."| Accounts
```

The boxes are the orders service and the payments service (which announce what happened), the accounts service (which turns each event into one email and keeps it) and the desk application (which reads the messages of an address). The accounts service writes into the table `messages`; the mail server of the company takes the emails from that table (#[[file:services/accounts/src/messages/outbox.ts]]). No other service writes the `messages` table: a search and the code graph find only the accounts service writing it (through the outbox).

## Components and Interfaces

### Accounts: listeners and texts

- `writeToCustomers` in #[[file:services/accounts/src/messages/on-events.ts]] registers the 'messages' listener for five topics: `order.placed` → `placedMessage(orderId)`, `order.cancelled` → `cancelledMessage(orderId, reason)`, `order.refused` → `refusedMessage(orderId, reason)`, `order.shipped` → `shippedMessage(orderId)`, `return.refunded` → `refundedMessage(orderId, amount)`. It is called in #[[file:services/accounts/src/main.ts]]. Meets AC-UPD-001.1, AC-UPD-002.1, AC-UPD-003.1, AC-UPD-004.1 and AC-UPD-005.1.
- The texts are in #[[file:services/accounts/src/messages/texts.ts]]. `Text` is `{subject, text}`. `refundedMessage` formats the amount with `shown` from #[[file:packages/common/src/money.ts]] (whole cents, two decimals and " €") and `growerMessage` and `resetMessage` in the same file belong to other features.
- Who sends the events (not changed here): `order.placed` in #[[file:services/orders/src/place-order.ts]]; `order.cancelled` in #[[file:services/orders/src/cancel-order.ts]] and #[[file:services/orders/src/stock-answer.ts]]; `order.refused` in #[[file:services/orders/src/payment-answer.ts]]; `order.shipped` in #[[file:services/orders/src/ship-order.ts]]; `return.refunded` in #[[file:services/payments/src/refunds.ts]]. The reasons carried are "Cancelled by the customer" (#[[file:services/orders/src/routes.ts]]), "Sold out: <names>" (stock-answer), "It was not paid within 24 hours" (#[[file:services/orders/src/worker.ts]]), "The card was refused three times" (payment-answer) and the reasons of the payment service (#[[file:services/payments/src/charge-order.ts]]: "We do not know this card any more", "The card service did not answer", or the reason Brackenpay gave). Meets AC-UPD-002.2 to AC-UPD-002.5 and AC-UPD-003.2.
- The wait of a refused order is 24 hours from the first refusal: `WAIT_FOR_CARD_MS` and `waitsUntil: o.waitsUntil ?? after(clock, WAIT_FOR_CARD_MS)` in #[[file:services/orders/src/payment-answer.ts]]. Meets AC-UPD-003.4.

### Accounts: outbox and table

- `outboxIn(messages, clock)` in #[[file:services/accounts/src/messages/outbox.ts]]: `send(to, text)` puts a record `{id: newId(), to, at: clock.now().toISOString(), ...text}` into the `messages` table; `to(email)` returns the records whose `to` equals `email.trim().toLowerCase()`, newest first (`.toReversed()`, because `Table.all` returns the oldest first, #[[file:packages/common/src/table.ts]]). Meets AC-UPD-001.2 and AC-UPD-001.4. The `to` field is stored as the event gave it; orders hold the account email, which the accounts service keeps in small letters.
- The table `messages` is created in #[[file:db/001-tables.sql]] with an id and a JSON record.

### Accounts: reading messages for the desk

- `GET /messages?to=<address>` in #[[file:services/accounts/src/routes.ts]] answers 404 `not_found` ("We do not know this page.") when the request has no `x-colleague` header, and otherwise returns `outbox.to(to)`.
- The desk's Messages page in #[[file:apps/desk/src/pages/messages.ts]] (route `GET /messages` in #[[file:apps/desk/src/routes.ts]], behind the colleague sign-in) asks the accounts service with the colleague header. It has a form with the field `to` and the button "Show"; for a typed address it shows each message with its subject, the first 16 characters of the time with "T" replaced by a space, and its text, newest first; when nothing was kept for the address it shows "We wrote nothing to <address>.". Meets AC-UPD-001.3 and AC-UPD-001.5.

## Data Models

- `Message` (#[[file:services/accounts/src/messages/outbox.ts]]): `id` a new id for each message; `to` the address of the recipient; `at` the time it was written as an ISO string; `subject` and `text` from the `Text` builders in #[[file:services/accounts/src/messages/texts.ts]]. Stored in the table `messages`.
- Events used and their fields (#[[file:packages/common/src/events.ts]]): `order.placed` `{orderId, customerId, email}`; `order.cancelled` `{orderId, email, reason, lines}`; `order.refused` `{orderId, email, reason}`; `order.shipped` `{orderId, email}`; `return.refunded` `{returnId, orderId, amount, email}`. The listeners list names 'messages' for all five topics (and 'payments' or 'growers' beside it for some).

## Error Handling

- Writing an email is one `put` into the `messages` table. If it fails, the queue keeps the message and works it again with a growing wait up to 60 seconds (#[[file:packages/common/src/valkey-queue.ts]]). The outbox stores no mark of an event it already wrote, so a message worked twice would write a second email with a new id; this is flagged on the feature page and is not changed here.
- A desk address with capitals or spaces is trimmed and looked up in small letters. If nothing was kept for the address, the desk says "We wrote nothing to <address>.". (AC-UPD-001.4, AC-UPD-001.5)
- A request to `GET /messages` without the colleague header is refused with 404 and no list. (AC-UPD-001.3)
- The reason is taken from the event as it comes; an order cancelled from a state without a reason would carry an empty string (`reason: order.history.at(-1)?.why ?? ''` in stock-answer). The email always ends with "You do not pay anything.".
- A refund email is written only after Brackenpay accepted the refund: the send of `return.refunded` in #[[file:services/payments/src/refunds.ts]] stands after `brackenpay.refund` and the update of the payment; if the refund fails, the payments listener throws and the queue works the message again, so no email is written until a refund went through. (AC-UPD-005.3)
- The emails are built in English only; there is no translation in the code.

## Testing Strategy

Tests in the repository check the emails through `outbox.to(...)` and the helper `subjects()` in #[[file:test/shop-in-memory.ts]] (the memory setup registers `writeToCustomers`, not `tellGrowers`). They were not run here.

- Placed and shipped subjects: test/order.test.ts (expects `Order <id> is on its way` and `Your order <id>`). (AC-UPD-001.1, AC-UPD-004.1)
- One cancellation email after two cancels: test/cancel-order.test.ts. (AC-UPD-002.6)
- Two "Please pay" emails in three refused tries, then cancelled with the reason: test/payment.test.ts. (AC-UPD-002.5, AC-UPD-003.1, AC-UPD-003.3)
- The reason "The card service did not answer" after 1, 5 and 15 minutes: test/payment.test.ts. (AC-UPD-003.2)
- One "on its way" email after two shipped calls: test/shipping.test.ts. (AC-UPD-004.2)
- Refund text with "28.40 €": test/returns.test.ts. (AC-UPD-005.1, AC-UPD-005.2)
- Kept order for 24 hours after a refused card: test/cancel-order.test.ts. (AC-UPD-003.4)

No test covers: the reasons "Cancelled by the customer", "Sold out: ..." as text of the email, "It was not paid within 24 hours"; the desk's Messages page and the lookup of an address in capitals or with spaces (AC-UPD-001.3 to AC-UPD-001.5); AC-UPD-002.3 as an email; AC-UPD-005.3; the rules REQ-UPD-006 and REQ-UPD-007. These should be checked by hand or get a test.