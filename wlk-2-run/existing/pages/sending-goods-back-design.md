---
inclusion: manual
kind: system-design
scope: feature
feature: sending-goods-back
---

# Sending goods back design

This is the design of the feature page Sending goods back.

## Overview

Sending goods back is the ordinary return of ordered pieces without a damage claim. The feature is made of the piece fields of the return form, the line checks in the Orders service, the remaining-pieces count across earlier returns, the 30-day limit from the shipment time and the refusal of a live plant outside a damaged return. The page meets REQ-RET-SEND-001 (choose pieces) and REQ-RET-SEND-002 (send within 30 days), and the rules REQ-RET-SEND-003 and REQ-RET-SEND-004. The form on the page, the return number, ownership and statuses stand on [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds); the damaged path on [Reporting damaged goods](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reporting-damaged-goods); the money on [Getting a refund](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/getting-a-refund); the desk press on [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk); the shelf on [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).

## Modules and Files

- #[[file:apps/shop-web/src/pages/order.ts]]: the return form builds one number field per order line named `line-<productId>`, with minimum 0, maximum the ordered quantity and value 0 (line 28); `sendBack` reads the form fields beginning with `line-`, turns the quantity into a number and posts them to the Orders service (lines 77-83).
- #[[file:services/orders/src/returns.ts]]: `RETURN_DAYS = 30` (line 10); `daysSince` (line 32); `checkMayComeBack`'s non-damaged branch (line 39); the per-line filter, lookup, plant refusal, remaining-pieces arithmetic and quantity check (lines 44-52); the stored record (lines 53-54).
- #[[file:services/orders/src/ship-order.ts]]: sets `shippedAt` when the order is marked shipped (line 16).
- #[[file:services/orders/src/routes.ts]]: `POST /orders/:id/returns` (line 61) and `GET /orders/:id` with the returns (lines 45-48).
- #[[file:services/orders/src/who-asks.ts]]: only the customer who owns the order can announce a return (lines 10-20).
- **Folder** #[[folder:services/orders/src]] and #[[folder:apps/shop-web/src]].

## Interfaces

- `POST /orders/:id/returns` takes `WantedReturn` `{ lines: Array<{ productId: string; quantity: number }>; isDamaged: boolean; picture?: string }` with the customer header. For a non-damaged return the route runs the 30-day check in `checkMayComeBack`, then the line checks in `announceReturn`.
- Refusals of a non-damaged return:
  - order not shipped: 409 `not_shipped`, "This order has not left our hall yet." (returns.ts line 35);
  - more than 30 days after `shippedAt`: 409 `too_late`, "An order can be sent back within 30 days." (returns.ts line 39);
  - a line of a product of the category `plants`: 409 `plants_stay`, "We take plants back only when they arrived damaged." (returns.ts line 47);
  - a line asking more than the remaining pieces or a non-integer quantity: 400 `wrong_input`, "Of <product name> you can send back <remaining pieces>." (returns.ts line 49);
  - no line with a quantity above 0: 400 `wrong_input`, "Please choose what you send back." (returns.ts line 52);
  - a line naming a product not in the order: 404 `not_found`, "We do not know this product." (returns.ts line 46).
- On success the route answers the stored `Return` and the shop redirects to the order page with "Please write <return number> on your parcel." (order.ts line 82; #[[file:packages/pages/src/forms.ts]] lines 11-14).
- The event stream after the announcement is described on [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds) and [Getting a refund](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/getting-a-refund).

## Data Models

The feature reads the `Order` fields `lines` (productId, name, quantity, price, category), `shippedAt`, `goods` and `voucher` (#[[file:services/orders/src/order.ts]] lines 17-41) and writes the shared `Return` record (#[[file:services/orders/src/returns.ts]] lines 13-25) to the `returns` table (#[[file:db/001-tables.sql]] line 7):

| Field used by this feature | Type | Rule |
| --- | --- | --- |
| `lines[].quantity` | number | must be a whole number above 0 and at most the remaining pieces |
| `lines[]` | `OrderLine[]` | built from the ordered line with the chosen quantity; the product must be in the order |
| `shippedAt` | string or null | the start of the 30-day window; null means not shipped |
| `picture` | string or null | kept on the return when a picture is sent, also without the damage flag |

The `orders` table holds `shippedAt` inside each order document; `returns` holds the return documents; no table is added by this feature.

### What else changes this data

The code graph and a search show no other writer of the `returns` or `orders` tables: `returns` is registered only in #[[file:services/orders/src/main.ts]] line 14 and written only by #[[file:services/orders/src/returns.ts]]; `orders` is written only by the Orders service. The `stock` table is changed by the Catalogue service on the event `return.arrived` (#[[file:services/catalogue/src/stock-question.ts]] lines 14-20), described on [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).

## Algorithms and Logic

1. **Form fields.** For each line of the order the form renders `<input name="line-<productId>" type="number" min="0" max="<ordered quantity>" value="0">` labelled with the product name (order.ts line 28). The maximum on the page is the ordered quantity, not the remaining pieces; the server checks the remaining pieces and names them in its message.
2. **Reading the form.** `sendBack` takes every form field whose name starts with `line-`, turns the text after `line-` into `productId` and `Number(quantity)` into a number, and sends the list with `isDamaged: form.damaged === 'yes'` and `picture: form.picture` (order.ts lines 79-81).
3. **Zero and non-numeric lines.** `wanted.lines.filter(l => l.quantity > 0)` keeps only quantities above 0 (returns.ts line 45); zero, negative and NaN values from `Number(...)` are left out before any check. If nothing remains the request is refused with "Please choose what you send back." (line 52).
4. **One line at a time.** For each kept line the service looks up the matching order line (`need(..., 'product')` answers 404 when absent), refuses a category `plants` line when `!wanted.isDamaged` (line 47), counts `left = ordered.quantity - sum of all lines of all earlier returns of the order for this product` (lines 44 and 48; all statuses and damaged or not are counted because `returns.all({ orderId })` is flattened), and refuses a non-integer or `quantity > left` with the message naming `left` (line 49). `quantity === left` is accepted.
5. **30-day window.** `daysSince(order.shippedAt, clock)` gives the elapsed milliseconds divided by 24 hours (line 32). The non-damaged branch refuses when `daysSince > 30` (lines 10 and 39), so a return announced less than or exactly 30 days after shipment is accepted and one later is refused. The count starts at `shippedAt`, set when the order is marked shipped (#[[file:services/orders/src/ship-order.ts]] line 16).
6. **Damaged branch.** When `isDamaged` is true the 7-day damage branch runs instead of the 30-day branch (lines 36-39); the picture check and the damage limit are on [Reporting damaged goods](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reporting-damaged-goods) (AC-RET-SEND-002.5).
7. **Storage.** The return is stored with status `announced`, the chosen lines, the picture or null, the damage flag and the refund amount (returns.ts lines 53-54). The picture is stored whether or not the damage flag is set (AC-RET-SEND-001.11).
8. **Repeated and simultaneous returns.** A second announcement is a new return record checked against the same limits; earlier returns include damaged and normal ones (AC-RET-SEND-001.9 and .10). The read of `earlier` and the `put` are not in one transaction and no lock is taken on the order, so two simultaneous announcements can each pass the same check; the open question is flagged at AC-RET-SEND-001.10. There is no idempotency key on this route, so a repeated submit creates a second return while the remaining pieces allow it.
9. **No reason.** The form and the `WantedReturn` input have no reason field (order.ts lines 27-29; returns.ts lines 26-30); the customer is not asked why (REQ-RET-SEND-004, concluded).

## Error Handling

| Condition | Code | Status | Message | Where |
| --- | --- | --- | --- | --- |
| Order not shipped | `not_shipped` | 409 | This order has not left our hall yet. | returns.ts line 35 |
| More than 30 days after shipment | `too_late` | 409 | An order can be sent back within 30 days. | returns.ts line 39 |
| Live plant without the damage flag | `plants_stay` | 409 | We take plants back only when they arrived damaged. | returns.ts line 47 |
| More pieces than remain, or not a whole number | `wrong_input` | 400 | Of <product name> you can send back <remaining pieces>. | returns.ts line 49 |
| No piece above 0 | `wrong_input` | 400 | Please choose what you send back. | returns.ts line 52 |
| Product not in the order | `not_found` | 404 | We do not know this product. | returns.ts line 46 |
| Order of another customer or not known | `not_found` | 404 | We do not know this order. | #[[file:services/orders/src/who-asks.ts]] lines 10-20 |

The shop app returns to the referring page with the message of a refused POST in the address (#[[file:apps/shop-web/src/routes.ts]] lines 14-35). Every check runs before `returns.put`, so a refused return leaves no record (REQ-RET-001.13 of [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds)).

What is only on paper: the returns handbook promises that sending something back costs the customer nothing and Dapplepost bills the shop; no code charges or records a return cost. A decision on SHP-23 says an opened bag of seeds is not taken back and the customer reads this before sending; no code checks opened bags or shows such a notice. The handbook also says the customer brings a raised bed back on the way; no code handles that transport.

## Testing Strategy

- #[[file:test/returns.test.ts]] lines 18-30 prove that a return the day 30 after shipment is accepted and that one a millisecond later is refused (`too_late`).
- #[[file:test/returns.test.ts]] lines 32-37 prove the remaining-pieces refusal after a first return, and the refusal of an empty selection.
- #[[file:test/returns.test.ts]] lines 39-46 prove that a live plant without the damage flag is refused (`plants_stay`).
- #[[file:test/pages.test.ts]] lines 55-80 prove the form with the per-line fields reaches the Orders service and the message "Please write R-".
- Not covered by a test: the non-integer quantity refusal, an unknown product, `quantity === left`, the zero-line filter, a picture sent with a non-damaged return, and the simultaneous announcement case. These are read from the code above.

## How this design meets the criteria

| Criterion | Where met |
| --- | --- |
| AC-RET-SEND-001.1 | Order form line fields, #[[file:apps/shop-web/src/pages/order.ts]] line 28 |
| AC-RET-SEND-001.2 | `filter(l => l.quantity > 0)`, #[[file:services/orders/src/returns.ts]] line 45 |
| AC-RET-SEND-001.3 | `sendBack` line parsing, order.ts line 80 |
| AC-RET-SEND-001.4 | `left` calculation and `quantity > left` check, returns.ts lines 48-49; test returns.test.ts lines 33-35 |
| AC-RET-SEND-001.5 | Same check and message, returns.ts lines 48-49; 400 #[[file:packages/common/src/refused.ts]] line 10; test returns.test.ts lines 32-37 |
| AC-RET-SEND-001.6 | `!Number.isInteger(quantity)`, returns.ts line 49; 400 refused.ts line 10 |
| AC-RET-SEND-001.7 | Filter line 45 and empty check line 52; 400 refused.ts line 10; test returns.test.ts line 36 |
| AC-RET-SEND-001.8 | `need(..., 'product')` returns.ts line 46; 404 refused.ts line 8 |
| AC-RET-SEND-001.9 | `returns.put(made)` returns.ts line 54 and `returns.all` line 44 |
| AC-RET-SEND-001.10 | `returns.all({ orderId }).flatMap(r => r.lines)`, returns.ts line 44, and line 48 |
| AC-RET-SEND-001.11 | `picture: wanted.picture || null` returns.ts line 53; picture field in the form order.ts line 29 |
| AC-RET-SEND-002.1 | `RETURN_DAYS = 30` line 10 and `>` check line 39; test returns.test.ts lines 18-22 |
| AC-RET-SEND-002.2 | `>` comparison accepts exactly 30 days, returns.ts line 39; test returns.test.ts lines 20-21 |
| AC-RET-SEND-002.3 | Same check, returns.ts line 39; 409 refused.ts line 3; test returns.test.ts lines 28-29 |
| AC-RET-SEND-002.4 | Only category `plants` is refused, returns.ts line 47; test returns.test.ts line 21 |
| AC-RET-SEND-002.5 | `if (wanted.isDamaged) … else if` returns.ts lines 36-39 |
| REQ-RET-SEND-003 | `daysSince` returns.ts line 32; check line 39; `shippedAt` #[[file:services/orders/src/ship-order.ts]] line 16 |
| REQ-RET-SEND-004 | No reason field: form order.ts lines 27-29; input #[[file:services/orders/src/returns.ts]] lines 26-30 (concluded) |