---
inclusion: manual
kind: system-design
scope: feature
feature: placing-an-order
---

# Placing an order design

## Overview

This is the design of the feature Placing an order. It covers the checks of the delivery address, the placement of the order from the basket, the order number, the request identifier that makes a double click one order, and the wait before the order goes on. It meets REQ-ORDER-PLCE-001 to REQ-ORDER-PLCE-005. It does not design the checkout page, the card charge, the stock check after the wait, the emails, cancelling or changing the address.

## Architecture

```mermaid
flowchart LR
  C[Shop checkout page] -->|POST /orders with x-request-id| R[Orders route]
  R --> I[onceOnly]
  I -->|new request| P[placeOrder]
  I -->|same request| T[(requests table)]
  P -->|GET /baskets/:id| B[Basket]
  P -->|POST /baskets/:id/ordered| B
  P --> A[checkedAddress and checkWhereTo]
  P --> N[nextOrderNumber]
  N --> K[(counters table)]
  P --> O[(orders table)]
  P --> Q[Queue order.placed]
  W[Worker every 30 seconds] -->|submitted after graceUntil| O
  W --> Q2[order.to-check]
```

The boxes are the checkout page #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L27-L36]], the route `POST /orders` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L31-L37]], `onceOnly` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L14-L30]], `placeOrder` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L28-L49]], the table `requests` #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L8-L8]], the Basket service #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L22-L58]], `checkedAddress` and `checkWhereTo` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/address.ts#L6-L23]], `nextOrderNumber` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order-number.ts#L10-L15]], the table `counters` #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L9-L9]], the table `orders` #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L6-L6]], the Queue #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L30-L45]] and the round of the worker #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L10-L21]], which belongs to the design of [Orders being checked and confirmed](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/orders-being-checked-and-confirmed).

## Components and Interfaces

### Route `POST /orders`

#[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L31-L37]]. It reads the header `x-customer-id`; without it, it answers 404 "We do not know this customer." It reads the body as `Wanted` without `customerId` (`email`, `address`, `cardId`, `total`), calls `onceOnly` with the header `x-request-id` and `placeOrder`, and returns the stored order. A missing body answers 400 "The request holds no readable data." #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L54-L60]].

### Address checks

`checkedAddress` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/address.ts#L4-L16]] trims each of `name`, `street`, `postcode` and `town`, refuses an empty value with 400 and "Please enter <a name|a street and a number|a postcode|a town>.", refuses more than 100 characters with 400 and "Please enter <the part> in at most 100 letters.", and refuses a postcode that is not exactly five digits with 400 and "A postcode has five digits." The limit is 100 characters, so 100 is accepted and 101 is refused. `checkWhereTo` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/address.ts#L18-L23]] refuses with 409 `no_plants_to_islands` and "We cannot send live plants to the islands. Please take them out of your basket." when the postcode begins with `99` and any line has category `plants`. It accepts the other categories and an island address without plants. The same two checks are also used by the address change of an order #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/change-address.ts#L7-L14]], which belongs to [Changing the delivery address](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/changing-the-delivery-address).

### `placeOrder`

#[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L28-L49]] does these steps in this order:

1. check the address (line 30);
2. refuse a missing `cardId` with 400 "Please enter a card." (line 31);
3. ask Basket `GET /baskets/<customerId>` (line 33); refuse an empty basket with 409 `empty_basket` and "Your basket is empty." (line 34);
4. refuse when `now.total` differs from `wanted.total` with 409 `price_changed` and "A price has changed since you opened this page. Please look at the new total." (line 35);
5. check the island rule against the lines of the basket (line 36);
6. ask Basket `POST /baskets/<customerId>/ordered` (line 37); Basket removes the basket, marks a valid voucher used, returns the priced basket, and puts the basket back if pricing fails #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L47-L58]]; refuse again when the returned lines are empty, e.g. because another request took the basket first (line 38);
7. build the order (lines 39-45), store it in `orders` and send `order.placed` with `orderId`, `customerId`, `email` (lines 46-47).

`placeOrder` uses the Basket service through `neighbour('basket', ...)` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L14-L14]] with the 10-second timeout and 503 refusal of #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L8-L22]].

### `onceOnly`

#[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L10-L30]]. Without a request identifier it calls `make()` and returns the id (line 15). With one, it tries to add `{ id: requestId, orderId: null }` to `requests` (line 16, `add` fails when the record exists #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L15-L15]]). If the record exists, it reads it; when it holds an `orderId`, that id is returned (line 18). Otherwise it sleeps 100 ms and looks again, at most 100 times (lines 10-11, 19-20); after the 100th look it throws 503 `still_working` with "We are still working on your order. Please look at \"My orders\" in a minute." (line 19). The first request runs `make()`, stores the returned id under the request identifier (line 24) and returns it. When `make()` throws, it removes the request record (line 27) and rethrows (line 28). If the basket is taken by two requests with different identifiers, the second gets an empty basket and is refused by `placeOrder` line 38.

### `nextOrderNumber`

#[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order-number.ts#L9-L16]]. It takes the UTC year of `clock.now()`, uses the counter record `orders-<year>` starting at 0 (line 13), raises it through `change` (line 14) and returns `QF-<year>-<number padded to six digits>` (line 15). `change` locks the record with `select ... for update` inside a transaction #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L16-L22]], so two orders at the same moment get different numbers.

### Grace time and the worker

#[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/settings.ts#L4-L8]]: `GRACE_MS` is `numberSetting('GRACE_MINUTES', 1) * MINUTE`, so it is 1 minute when the setting is absent or empty #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/settings.ts#L8-L14]], and compose.yaml sets `GRACE_MINUTES` to `1` #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L22-L23]]. An invalid value (not a number or below 0) stops the service at start with "GRACE_MINUTES is not a number: <value>". The worker runs a round every 30 seconds (`EVERY_MS`, #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/settings.ts#L8-L8]], loop in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L21-L24]]). In a round, each submitted order whose `graceUntil` is at or before the clock becomes `checking` and sends `order.to-check` with its lines #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L12-L19]]; the rest of the round belongs to [Orders being checked and confirmed](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/orders-being-checked-and-confirmed). The comparison is `isPast`, which is true when the time is equal to now #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/clock.ts#L19-L19]], so an order goes on at the first round at or after `graceUntil`.

## Data Models

### Order

The record is defined in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L21-L41]].

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | the order number `QF-<year>-<six digits>` |
| `customerId` | string | the customer |
| `email` | string | the email of the customer account |
| `placedAt` | ISO time | when the order was placed |
| `graceUntil` | ISO time | `placedAt + GRACE_MS`; until then the status is submitted and the customer can change their mind |
| `status` | `submitted`, `checking`, `confirmed`, `refused`, `paid`, `shipped`, `cancelled` | starts as `submitted` |
| `lines` | array | `productId`, `name`, `category`, `quantity`, `price` |
| `goods`, `delivery`, `total` | integer cents | sums from the basket |
| `voucher` | `{ code, worth }` or null | kept only when the voucher had no reason why not to count |
| `address` | `name`, `street`, `postcode`, `town` | trimmed address from the form |
| `cardId` | string | card reference from Payments |
| `waitsUntil` | ISO time or null | null at placing; set on a refusal |
| `shippedAt` | ISO time or null | null at placing |
| `history` | array of `{ at, status, why }` | first entry `{ placedAt, submitted, null }` |

### Other records

- `Counter` `{ id: "orders-<year>", last: number }` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order-number.ts#L4-L7]] in `counters`.
- `Answered` `{ id: requestId, orderId: string or null }` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L4-L8]] in `requests`.
- `OrderedBasket` returned by Basket: `{ lines, goods, voucher: { code, worth, whyNot } or null, delivery, total }` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L12-L18]].
- The tables `orders`, `requests` and `counters` each hold `id text primary key`, `data jsonb` and `made_at` #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L1-L10]].

## What else changes this data

The `orders` table is also written by the other parts of the Orders service: `cancelOrder` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L10-L22]], `changeAddress` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/change-address.ts#L7-L14]], `shipOrder` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L9-L20]], the stock answer listener #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L7-L22]], the payment answer listener #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L10-L23]] and the returns #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/returns.ts#L42-L67]]; each is described on the page of its own feature. The counter `counters` is written only through `nextOrderNumber`; `requests` only through `onceOnly`. The developer seed tool puts one shipped order directly into `orders`, with a card and a payment, for trying returns #[[file:quillfern-dev18-jdkql/quillfern-shop//tools/seed.ts#L25-L39]]; it is not a path of the shop.

## Decisions

- The total shown on the checkout page is checked against the basket before the basket is taken (lines 33-37), so an order is refused when a price changed instead of being stored at a total the customer did not see; handbook 08 says the same #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L33-L37]].
- The request identifier is stored in `requests` with a null order while the order is being made, so a parallel request waits for the result instead of making a second order (ticket SHP-20; #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L14-L25]]).
- The order number uses the UTC year because the counter is keyed by `getUTCFullYear()` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order-number.ts#L11-L12]]; the handbook names no time zone (see the flag on the feature page).
- The default wait is 1 minute in the code and in compose.yaml, while handbook 11 says 15 minutes and ticket SHP-17 says 1 minute was set for the fair of 11-13 September 2026 and 15 returned afterwards; the reason for the default in the code is not known #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/settings.ts#L5-L5]].

## Error Handling

| Situation | Answer | Where |
| --- | --- | --- |
| part of address empty or too long, postcode not five digits | 400 wrong_input with the message named above | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/address.ts#L6-L16]] |
| live plant to an island | 409 no_plants_to_islands, "We cannot send live plants to the islands. Please take them out of your basket." | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/address.ts#L21-L23]] |
| no card reference | 400 "Please enter a card." | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L31-L31]] |
| empty basket, before or after the basket is taken | 409 empty_basket, "Your basket is empty." | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L34-L38]] |
| total differs from the basket | 409 price_changed, "A price has changed since you opened this page. Please look at the new total." | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L35-L35]] |
| no customer reference | 404 "We do not know this customer." | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L32-L33]] |
| basket service silent for 10 seconds | 503 no_answer, "A part of the shop (basket) does not answer at the moment. Please try again in a minute." | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L17-L18]] |
| same request still working after 100 looks of 100 ms | 503 still_working, "We are still working on your order. Please look at \"My orders\" in a minute." | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L10-L20]] |
| making the order fails | the request record is removed and the error goes up | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L26-L29]] |
| the order is stored and `order.placed` cannot be sent | the error goes up (500 through the router) and `onceOnly` removes the request record; a retry with the same request identifier would then make a second order | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L46-L47]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L26-L29]] |

## Testing Strategy

- Address checks and the island rule: #[[file:quillfern-dev18-jdkql/quillfern-shop//test/address.test.ts#L7-L13]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//test/address.test.ts#L25-L29]].
- An order from basket to parcel, sold out, double click (including at the same moment), empty basket and changed price, and an order of somebody else as not found: #[[file:quillfern-dev18-jdkql/quillfern-shop//test/order.test.ts#L4-L56]].
- The checkout form flow with the order number QF-2026-000001: #[[file:quillfern-dev18-jdkql/quillfern-shop//test/pages.test.ts#L27-L43]].
- Not covered by a test: the 10-second wait limit of `onceOnly`, a new count in a new UTC year, the grace setting of another value or an invalid value, and a failure of the queue after the order is stored; check these by hand.