---
inclusion: manual
kind: system-design
scope: feature
feature: changing-the-delivery-address
---

# Changing the delivery address design

This is the design of the feature Changing the delivery address. The shop shows a form on the page of an order, sends the address to the orders service, and the orders service checks the parts, the order's state and the postcode area before it replaces the address on the order. Nothing else on the order changes and no message is sent.

## Overview

The feature meets AC-TRACK-ADDR-001.1 to AC-TRACK-ADDR-001.13 and AC-TRACK-ADDR-002.1 to AC-TRACK-ADDR-002.13, and REQ-TRACK-ADDR-003 and REQ-TRACK-ADDR-004. The form and its handler are in #[[file:apps/shop-web/src/pages/order.ts]] lines 24, 45 and 63-66; the field markup is #[[file:apps/shop-web/src/pages/checkout.ts]] lines 10-12; the shop route is #[[file:apps/shop-web/src/routes.ts]] line 47. The orders service route is #[[file:services/orders/src/routes.ts]] lines 53-55; the rules are in #[[file:services/orders/src/change-address.ts]] and #[[file:services/orders/src/address.ts]]; the owner check is #[[file:services/orders/src/who-asks.ts]]. It deliberately does not change the address saved on the account, does not record a history entry and sends no message.

## Architecture

The customer browser sends the form to the shop; the shop sends the address to the orders service; the orders service checks and writes the address of the order in PostgreSQL. The shop identifies the customer through the accounts service.

```mermaid
flowchart LR
  B["Customer browser"] --> S["Shop: Another address form"]
  S -->|"PUT /orders/:id/address"| O["Orders service: changeAddress"]
  O -->|"checkedAddress and checkWhereTo"| A["address.ts checks"]
  O --> P[("PostgreSQL: orders")]
  S -->|"GET /me with the session"| U["Accounts service"]
```

The boxes are the customer browser, the shop's form under the heading "Another address", the orders service's `changeAddress`, the checks of `address.ts`, the PostgreSQL table orders and the accounts service that tells the shop who is signed in.

## Components and Interfaces

- **Another address form** — #[[file:apps/shop-web/src/pages/order.ts]]: `whatCanBeDone` shows the form only for the status submitted (line 24) and passes `addressFields(order.address, name)` (line 45). #[[file:apps/shop-web/src/pages/checkout.ts]] lines 10-12 build the fields "Name", "Street and number", "Postcode" and "Town", each with `required` and filled with the stored address or the customer's name for the name field. It meets AC-TRACK-ADDR-001.1 and AC-TRACK-ADDR-001.2.
- **Shop handler** — `newAddress` in #[[file:apps/shop-web/src/pages/order.ts]] lines 63-66: without a signed-in customer it sends the browser to sign in with the order page as the way back (line 64); otherwise it reads the typed fields with `typed` (#[[file:packages/pages/src/forms.ts]] lines 4-8) and sends `PUT /orders/:id/address` with the header x-customer-id; it answers 303 to the page of the order with the message "We send it to the new address.". The route is #[[file:apps/shop-web/src/routes.ts]] line 47. It meets AC-TRACK-ADDR-001.3, AC-TRACK-ADDR-001.5 and AC-TRACK-ADDR-001.8.
- **Shop error handling** — #[[file:apps/shop-web/src/routes.ts]] lines 17-20 (`backWith`) and 30-32: a refused form returns 303 to the page it came from, with the refusal message in the query value `message`; the orders call gives up after 10 seconds with 503 and the message "A part of the shop (orders) does not answer at the moment. Please try again in a minute." (#[[file:packages/common/src/neighbour.ts]] lines 8-21). It meets AC-TRACK-ADDR-001.7 and AC-TRACK-ADDR-001.10.
- **Orders route** — #[[file:services/orders/src/routes.ts]] lines 53-55: `ownOrder` gives the order of the customer or 404 "We do not know this order."; `bodyOf` (#[[file:packages/common/src/router.ts]] lines 54-60) reads the JSON body or refuses with 400 "The request holds no readable data."; then `changeAddress` runs. It meets AC-TRACK-ADDR-001.9 and AC-TRACK-ADDR-002.13.
- **changeAddress** — #[[file:services/orders/src/change-address.ts]] lines 7-13: `checkedAddress(given)` runs first and may refuse with 400 (line 8); then inside `orders.change` (one record at a time, #[[file:packages/common/src/table.ts]] lines 13-14) it refuses with 409, code `label_printed`, when the status is not `submitted` (line 10); then `checkWhereTo(address, order.lines)` may refuse with 409, code `no_plants_to_islands` (line 11); otherwise it returns the order with `address` replaced and every other field as it was (line 12). It meets AC-TRACK-ADDR-001.4, AC-TRACK-ADDR-001.6, AC-TRACK-ADDR-001.11, AC-TRACK-ADDR-001.12 and AC-TRACK-ADDR-001.13.
- **Address checks** — #[[file:services/orders/src/address.ts]]: `LONGEST` is 100 (line 4). `checkedAddress` (lines 6-16) trims each of name, street, postcode and town (line 8), refuses an empty part with 400 and a message naming the part (line 9, with the names at line 13), refuses a part longer than 100 letters with 400 and a message naming the part (line 10), and requires exactly five digits in the postcode with 400 "A postcode has five digits." (line 14). `isOnAnIsland` tests whether the postcode starts with `99` (line 18); `checkWhereTo` (lines 21-22) refuses an island postcode when at least one line has category `plants` with 409 "We cannot send live plants to the islands. Please take them out of your basket.". It meets AC-TRACK-ADDR-002.1 to AC-TRACK-ADDR-002.12.
- **Who asks** — #[[file:services/orders/src/who-asks.ts]] lines 10-20: the route requires a customer id and the order must belong to it; another customer's order and an unknown order both answer 404 "We do not know this order."; a request with only the colleague header has no customer id and is refused the same way. It meets AC-TRACK-ADDR-001.9.
- **Refusals** — #[[file:packages/common/src/refused.ts]] lines 1-15: `Refused` has a code, a message and a status that is 409 unless given; `wrongInput` is 400; `notFound` is 404. It meets the status codes of AC-TRACK-ADDR-001.11, AC-TRACK-ADDR-001.12 and AC-TRACK-ADDR-002.2 to AC-TRACK-ADDR-002.13.

The order of the checks is: field format and length (line 8 of change-address.ts), then the order's status (line 10), then the island rule (line 11). A form with an empty town on an order that has gone on therefore receives the message about the town, not the message about the label.

## Data Models

The only record this feature changes is the `Order` of #[[file:services/orders/src/order.ts]] lines 21-41, and within it only `address` (`{ name, street, postcode, town }`, lines 10-15). The stored address is the trimmed text of the four fields; each has from 1 to 100 characters and the postcode matches `^\d{5}$`. The other fields of the order, including `history` and `waitsUntil`, are kept as they were (change-address.ts line 12). The rules of the order record are in the design of Following and changing orders.

### What else changes this data

The code graph has no nodes for the tables: a call with the name `orders` returned only the type definitions and route dependencies. The list below was looked for by searching the code for the table name.

- **orders**: placed by #[[file:services/orders/src/place-order.ts]] line 46, which sets the first address of the order; after that the address is replaced only by #[[file:services/orders/src/change-address.ts]] lines 9-13. The other writers change other fields and keep the address as it is: #[[file:services/orders/src/cancel-order.ts]] lines 12-16, #[[file:services/orders/src/payment-answer.ts]] lines 12-17, #[[file:services/orders/src/stock-answer.ts]] lines 10-16, #[[file:services/orders/src/ship-order.ts]] lines 11-17 and #[[file:services/orders/src/worker.ts]] lines 14-17. #[[file:tools/seed.ts]] line 37 writes sample orders into an empty database.
- The address saved on the customer's account is in the `accounts` table of the accounts service; it is written by the checkout after an order is placed (#[[file:apps/shop-web/src/pages/checkout.ts]] line 34). This feature does not call the accounts service to change it, which is why REQ-TRACK-ADDR-004 holds.

## Error Handling

| Condition | What the person sees | Criterion |
| --- | --- | --- |
| A part of the address is empty after trimming | 400 with the message naming the part, such as "Please enter a town."; back on the form's page | AC-TRACK-ADDR-002.2 to AC-TRACK-ADDR-002.5 |
| A part is longer than 100 letters | 400 with the message naming the part, such as "Please enter a name in at most 100 letters." | AC-TRACK-ADDR-002.7 to AC-TRACK-ADDR-002.10 |
| The postcode is not five digits | 400 "A postcode has five digits." | AC-TRACK-ADDR-002.11 |
| The body is not readable JSON | 400 "The request holds no readable data." | AC-TRACK-ADDR-002.13 |
| The order's status is not submitted | 409, code label_printed, message "The label is printed already. The address can no longer be changed." | AC-TRACK-ADDR-001.11 |
| An island postcode with a live plant in the order | 409, code no_plants_to_islands, message "We cannot send live plants to the islands. Please take them out of your basket." | AC-TRACK-ADDR-001.12 |
| Another customer's order, unknown order, or no customer id (the desk) | 404 "We do not know this order.", nothing changed | AC-TRACK-ADDR-001.9 |
| Not signed in | 303 to the sign-in page with "Please sign in first." and the order page as the way back | AC-TRACK-ADDR-001.8 |
| Orders service silent for 10 seconds or failing | back to the form's page with "A part of the shop (orders) does not answer at the moment. Please try again in a minute." | AC-TRACK-ADDR-001.10 |

Every refusal from the orders service reaches the shop as a `Refused` with the same code, message and status (#[[file:packages/common/src/neighbour.ts]] lines 19-20); the shop returns to the form's page with the message.

## Testing Strategy

The repository holds these tests; none was run while writing this design.

- #[[file:test/address.test.ts]] test "the address changes until the order goes on" (lines 15-23) checks that a change before the grace time ends is stored and that after the order has gone on the change is refused with label_printed (AC-TRACK-ADDR-001.4, AC-TRACK-ADDR-001.11).
- #[[file:test/address.test.ts]] test "no live plants to the islands, everything else goes" (lines 7-13) checks `checkWhereTo` through placing an order: an island address with a live plant is refused no_plants_to_islands and accepted without the plant (AC-TRACK-ADDR-001.12, AC-TRACK-ADDR-001.13). The same function is called by `changeAddress` line 11.
- #[[file:test/address.test.ts]] test "an address needs every part, and a postcode of five digits" (lines 25-29) checks `checkedAddress` for an empty town, a four-digit postcode and no address at all (AC-TRACK-ADDR-002.2 to AC-TRACK-ADDR-002.5, AC-TRACK-ADDR-002.11).
- #[[file:test/pages.test.ts]] test "whose session ended comes back to the order, not to its form" (lines 82-86) checks the sign-in way back to the page of the order (AC-TRACK-ADDR-001.8).
- #[[file:test/order.test.ts]] test "somebody else sees the order as if it did not exist" (lines 49-56) checks the owner check of the orders service for another customer and the desk on neighbouring routes; the address route uses the same `ownOrder` (AC-TRACK-ADDR-001.9).

Checked by hand in the design: no test sends an address change from another customer or from the desk, or with a body that is not readable JSON; those rules rest on #[[file:services/orders/src/who-asks.ts]] lines 17-20 and #[[file:packages/common/src/router.ts]] lines 54-60.

## Decisions

- The address can be changed only while the order's status is `submitted`. Reason: the comment in #[[file:services/orders/src/change-address.ts]] line 6, "The label is printed when the order goes on, so the address can be changed only before." The interview says until the parcel is packed, which stands as a flagged difference on the feature page. No code in the repository prints a label; the message uses that wording.
- The address checks are shared with placing an order: `checkedAddress` and `checkWhereTo` are the same functions used by #[[file:services/orders/src/place-order.ts]] lines 21 and 29. Reason: one set of rules for the address in both places; the checks stand in #[[file:services/orders/src/address.ts]].
- No live plants to postcodes beginning with 99. Reason: ticket SHP-27, because the plant office of the islands wants a health certificate of 45 euros for each parcel and there is no contract yet.
- The order's state is checked before the island rule, and the field checks before both. Reason: the order of the calls in #[[file:services/orders/src/change-address.ts]] lines 8-11.
- A change keeps every other field and adds no history entry and no message. Reason not known beyond the code: #[[file:services/orders/src/change-address.ts]] line 12 returns `{ ...order, address }`; the feature page states this as a rule.
- The address saved on the customer's account is not changed by this feature. Reason not known beyond the code: the route writes only the order record, while the checkout writes the account address at placing (#[[file:apps/shop-web/src/pages/checkout.ts]] line 34).