---
inclusion: manual
kind: system-design
scope: feature
feature: telling-growers-about-plant-sales
---

# Telling growers about plant sales design

## Overview

This design covers the feature page Telling growers about plant sales: the accounts service listens to paid orders, sends each grower the lines of its own plants, tries three times and writes an email to the desk when the grower's computer cannot be reached. It meets REQ-GROW-001 and REQ-GROW-002 (criteria AC-GROW-001.1 to AC-GROW-002.7) and the rule REQ-GROW-003. It does not design the payment that makes an order paid, what the grower's computer does with the message, the list of growers (no screen keeps it) or the customer emails.

## Architecture

```mermaid
flowchart LR
  Orders["Orders (services/orders)"] -->|"order.paid"| Accounts["Accounts (services/accounts)"]
  Accounts -->|"POST JSON to the grower's address"| Grower["Grower's computer"]
  Accounts -->|"outbox.send to desk@quillfern.test"| Messages["Table messages"]
```

The boxes are the orders service (which announces a paid order), the accounts service (which builds the message, sends it and writes the desk email), the computer of the grower (the address kept in the grower's record) and the table `messages` (where the desk email is kept like any other message of the outbox).

## Components and Interfaces

### Accounts: telling growers

- #[[file:services/accounts/src/messages/growers.ts]] holds the whole feature. `Grower` is `{id, name, address, productIds: string[]}`. `TRIES = 3`, `DESK = 'desk@quillfern.test'`.
- `tellGrowers(deps)` registers the 'growers' listener for `order.paid`. For each grower in the table `growers` it keeps the order's lines whose `productId` is in the grower's `productIds`; when at least one is left it awaits `tell(deps, grower, orderId, theirs)` — one grower after the other. Meets AC-GROW-001.1 to AC-GROW-001.3.
- `tell` builds the JSON body `{"what":"paid","order":<orderId>,"lines":[{"productId":...,"quantity":...}]}` from the grower's lines only — no customer name, address or email is read from the event. It POSTs it to `grower.address` with the header `content-type: application/json` and `AbortSignal.timeout(10_000)`; a network error becomes `null`. The call is repeated up to `TRIES` times with `await Bun.sleep(waitMs)` before the second and the third try; it stops at the first answer with `ok` (status 200 to 299). After three failed tries it calls `outbox.send(DESK, growerMessage(grower.name, orderId))`. Meets AC-GROW-001.4, AC-GROW-001.5 and AC-GROW-002.1 to AC-GROW-002.6.
- The wiring is in #[[file:services/accounts/src/main.ts]]: `tellGrowers({ queue, growers: table('growers'), outbox, call: fetch, waitMs: 5 * SECOND })`. The wait between tries is 5 seconds. Meets AC-GROW-002.2.
- The desk email text is `growerMessage` in #[[file:services/accounts/src/messages/texts.ts]]: subject `<name> was not told about <order>`, text `We tried three times. Please call <name>.`. It goes through the same `outbox` as the customer emails (#[[file:services/accounts/src/messages/outbox.ts]]), so the record lands in the `messages` table under desk@quillfern.test and the desk can read it on its Messages page (#[[file:apps/desk/src/pages/messages.ts]]). Meets AC-GROW-002.6 and AC-GROW-002.7.
- The trigger is `order.paid`, sent in #[[file:services/orders/src/payment-answer.ts]] when a payment answer says paid and the order stands at paid; the listeners list in #[[file:packages/common/src/events.ts]] names 'growers' as its only listener.

## Data Models

- Grower record in the table `growers` (#[[file:db/001-tables.sql]]): `id`, `name`, `address` (the address of the grower's computer), `productIds` (the products this grower grows). The seed puts the list from #[[file:tools/seed/people.ts]] into the table (#[[file:tools/seed.ts]]): one grower, Dellbrook Nursery, for lady-fern, hosta and barrenwort. (REQ-GROW-003)
- Event `order.paid` `{orderId, email, lines: OrderedLine[]}`; the listener uses `orderId` and `lines`, and ignores `email`. Each line has `productId`, `name`, `quantity` and `price`; the message to the grower carries only `productId` and `quantity` of the grower's lines.
- The desk email is a `Message` record `{id, to, at, subject, text}` with `to` = desk@quillfern.test, kept in the `messages` table.

## Error Handling

- A network failure, a timeout of 10 seconds and any answer without a success status count as a failed try; the next try comes after 5 seconds. In the worst case a grower takes three times 10 seconds plus two waits of 5 seconds, about 40 seconds, before the desk email is written. (AC-GROW-002.1 to AC-GROW-002.4)
- The listener works the messages of the queue one after the other (#[[file:packages/common/src/valkey-queue.ts]]): while one grower is being tried, the next grower of the same order and later paid orders wait. This is not changed here.
- The queue works a message again when the service stops in the middle. `tellGrowers` keeps no record of a paid order already told, so a second working would send the message to the growers again; this is flagged on the feature page and is not changed here. (AC-GROW-001.1)
- If writing the desk email fails, the error escapes the listener and the queue keeps the message and works it again, with a growing wait up to 60 seconds.
- A grower whose record has none of the order's products is not called at all. A grower that answers with a success status is not called again and no email goes to the desk. (AC-GROW-001.2, AC-GROW-002.5)

## Testing Strategy

The repository has one test file for this feature, #[[file:test/growers.test.ts]], with a memory queue, a memory table of one grower (Dellbrook Nursery for `fern`) and a fake `fetch` that records the bodies and answers the given statuses. It was not run here; the test uses `waitMs: 0`.

- A grower hears only about its own plants and nothing about the customer: the first paid order carries fern and rake, the second only rake; the fake fetch records one body for the first order with fern and quantity 2 only. (AC-GROW-001.1 to AC-GROW-001.4)
- Three tries and then the desk: the fake fetch answers 500 three times and the desk receives one email with the subject "Dellbrook Nursery was not told about QF-1". (AC-GROW-002.1, AC-GROW-002.4, AC-GROW-002.6)

No test covers: the 5-second wait (the service passes `5 * SECOND`, the test 0), the 10-second timeout per try (AC-GROW-002.3), the POST headers (AC-GROW-001.5), AC-GROW-002.5, AC-GROW-002.7, two growers on one order (AC-GROW-001.3 for more than one grower), and REQ-GROW-003. The shared memory setup of the other tests (#[[file:test/shop-in-memory.ts]]) registers `writeToCustomers` but not `tellGrowers`, so the end-to-end tests of the shop never exercise grower messages. These points should be checked by hand or get a test.