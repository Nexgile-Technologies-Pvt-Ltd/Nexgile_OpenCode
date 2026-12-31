# Orders

## Responsibility

Orders turns a customer's basket into an order and follows it until shipped, cancelled or sent back: number, status, history, address, returns, and a round every 30 seconds #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L1-L24]]. Pricing and consuming baskets belong to [Basket](/.nexgile/steering/design-basket-part-2.md), stock to [Catalogue](/.nexgile/steering/design-catalogue-part-2.md), charges and refunds to [Payments](/.nexgile/steering/design-payments-part-2.md), emails to [Accounts](/.nexgile/steering/design-accounts-part-2.md), pages to [Shop](/.nexgile/steering/design-shop-part-2.md), [Desk](/.nexgile/steering/design-desk-part-2.md) and [Pages](/.nexgile/steering/design-pages-piece.md). Rules are on [Placing an order](/.nexgile/features/placing-an-order.md), [Orders being checked and confirmed](/.nexgile/features/orders-being-checked-and-confirmed.md), [Cancelling an order](/.nexgile/features/cancelling-an-order.md), [Changing the delivery address](/.nexgile/features/changing-the-delivery-address.md), [Shipping an order](/.nexgile/features/shipping-an-order.md), [Sending goods back](/.nexgile/features/sending-goods-back.md), [Returns and refunds](/.nexgile/features/returns-and-refunds.md), [Receiving a returned parcel at the desk](/.nexgile/features/receiving-a-returned-parcel-at-the-desk.md), [Getting a refund](/.nexgile/features/getting-a-refund.md) and [Viewing my orders](/.nexgile/features/viewing-my-orders.md).

## Interfaces

Identity comes only from headers `x-customer-id` and `x-colleague` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/who-asks.ts#L5-L7]].

| Route | Caller | Lines |
| --- | --- | --- |
| `POST /orders` | Shop; `x-request-id` makes it once-only | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L31-L37]] |
| `GET /orders` | Shop, Desk (by email), Accounts deletion | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L38-L44]] |
| `GET /orders/:id` | Shop and Desk; includes returns | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L45-L48]] |
| `POST /orders/:id/cancel` | Shop; owner only | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L49-L52]] |
| `PUT /orders/:id/address` | Shop; owner only | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L53-L56]] |
| `POST /orders/:id/shipped` | Colleague only; Concluded: no page or job calls it | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L57-L60]] |
| `POST /orders/:id/returns` | Shop; owner only | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L61]] |
| `POST /returns/:id/arrived` | Desk **The parcel is here**; colleague only | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L62-L65]] |

Callers in code: Shop #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L33]], #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L33-L83]]; Desk #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/pages/find.ts#L8-L12]], #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/pages/order.ts#L8-L22]]; Accounts #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L14-L16]].

Messages sent (listeners in Common #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L33-L47]]):

| Message | Listeners | When | Lines |
| --- | --- | --- | --- |
| `order.placed` | Accounts | Stored | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L46-L47]] |
| `order.to-check` | Catalogue | Grace time over | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L12-L18]] |
| `order.confirmed` | Payments | Hall complete or repeated | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L13-L19]] |
| `order.refused` | Accounts | Card refused, tries left | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L20-L21]] |
| `order.paid` | Accounts (growers) | Paid | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L19]] |
| `order.cancelled` | Accounts, Payments | Cancellation (also from `stock.answered`) | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L20]] |
| `order.shipped` | Accounts | First shipping | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L18]] |
| `stock.to-release` | Catalogue | Cancelled refused order, or cancelled checking order answered complete | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L18-L19]] |
| `payment.to-return` | Payments | Paid after cancellation | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L18]] |
| `return.arrived` | Payments, Catalogue | Announced return arrived | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/returns.ts#L61-L65]] |

Messages received:

- `stock.answered` (Catalogue): in `checking`, complete → `confirmed` + history and `order.confirmed`; missing → `cancelled` with `Sold out: <names>`, `order.cancelled`, no `order.confirmed`. Already cancelled and complete → `stock.to-release`. Others unchanged; unknown order ignored #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L8-L21]].
- `payment.answered` (Payments): in `confirmed` or `refused`, paid → `paid` + history, clear wait, `order.paid`; refused → `refused` + reason, set 24-hour wait once, cancel `The card was refused three times` if `triesLeft === 0`, else `order.refused`. Paid on a cancelled order → `payment.to-return`. Others unchanged #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L11-L22]].
- `return.refunded` (Payments): return becomes `refunded`; no message #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/returns.ts#L69-L71]].

**Schedule:** one round at start and every 30 seconds: submitted orders past `graceUntil` become `checking` with `order.to-check`; refused orders past `waitsUntil` are cancelled with `It was not paid within 24 hours`. Failure logs `the round of the worker failed`; next round after 30 seconds #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L21-L24]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L10-L21]]. In-process loop, not a queue job.

## Data it owns

Tables `orders`, `returns`, `requests`, `counters`: JSON documents with id and `made_at` #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L7-L10]], GIN-indexed on `orders` and `returns` #[[file:quillfern-dev18-jdkql/quillfern-shop//db/002-indexes.sql#L1-L2]]. Only Orders writes them at runtime; seed writes one example shipped order and its counter #[[file:quillfern-dev18-jdkql/quillfern-shop//tools/seed.ts#L31-L37]].

- `orders`: number as id, customer, email, placed/grace times, status (`submitted`, `checking`, `confirmed`, `refused`, `paid`, `shipped`, `cancelled`), lines with category, goods, voucher, delivery, total, address, card id, waiting/shipping times, history #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L8-L44]]; each change appends a UTC ISO history entry #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L43-L44]].
- `returns`: id `R-` + eight characters, order, customer, email, time, status (`announced`, `arrived`, `refunded`), damage flag, picture data URL, lines, amount fixed at announcement #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/returns.ts#L13-L25]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/returns.ts#L53]].
- `counters`: `orders-<UTC year>` with `last`, raised in a row-locked `change`, restarting at 0 each year #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order-number.ts#L10-L16]].
- `requests`: `x-request-id` → `orderId` null while working, then the order number #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L4-L8]].

Concluded: Orders deletes none of these; the only `remove` is a failed placement #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L26-L28]]. Account deletion leaves orders here #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L10]].

## Depends on

- **Basket** ([Basket](/.nexgile/steering/design-basket-part-2.md)): GET `/baskets/:customerId` reads lines and total; POST `/baskets/:customerId/ordered` consumes it #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L32-L38]]. Slow or away: after 10 seconds `no_answer` 503 "A part of the shop (basket) does not answer at the moment. Please try again in a minute."; refusals pass through; nothing stored #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L8-L21]]. The POST removes the basket: one of two simultaneous requests gets an empty basket #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L47-L58]].
- **PostgreSQL** ([PostgreSQL](/.nexgile/steering/design-system-overview-2.md)): four tables; `change` locks the row `for update` in a transaction #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L16-L22]]. While away, routes answer 500 `broken` "Something went wrong on our side. Please try again." #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L34-L37]]; the worker logs and retries next round #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L21-L24]].
- **Queue** ([Queue](/.nexgile/steering/design-system-overview-2.md)): one list per topic and listener; message stays in `doing` until work succeeds, retried at start-up if left, failing handler waits doubling 1 to 60 seconds #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L7-L39]]. At least once; handlers stand repeats. Failed send makes a route answer 500 after its database write; `POST /orders` frees the request id #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L26-L28]].
- **Common** ([Common](/.nexgile/steering/design-common-piece.md)): tables, queue client, HTTP client, router and errors, clock, money, settings #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L15-L24]].

Catalogue, Payments and Accounts are reached only through the queue topics above.

## Settings

| Name | What it changes | When unset | Lines |
| --- | --- | --- | --- |
| `GRACE_MINUTES` | Minutes to change one's mind | 1 minute; non-number or below 0 stops start; `compose.yaml` sets 1 | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/settings.ts#L4-L5]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/settings.ts#L8-L14]], #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L22-L23]] |
| `PORT` | HTTP port; required | no start; `compose.yaml` sets 3000 | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L20-L24]] |
| `DATABASE_URL` | PostgreSQL connection; required | no start; `compose.yaml` sets it | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L15-L17]] |
| `QUEUE_URL` | Queue connection; required | no start; `compose.yaml` sets it | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L15-L17]] |
| `BASKET_URL` | Basket base address; required | no start; `compose.yaml` sets it | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L14]] |

Fixed: round every 30 seconds #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/settings.ts#L8]]; idempotency polls every 100 ms up to 100 times then 503 #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L10-L11]]; refused order waits 24 hours #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L7-L8]]; return 30 days, damage 7 days #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/returns.ts#L10-L11]]; address part at most 100 letters, postcode 5 digits #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/address.ts#L4-L15]]; 10 orders per page #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order-list.ts#L4]].

## Running it

Compose service `orders` #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L47]] uses the shared program block: Bun 1.4.5-slim, working dir, read-only source #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L4-L8]], after seed and a healthy queue #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L24-L26]]. Start-up connects, registers three listeners, serves routes, then loops rounds #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L13-L24]]. The shared server adds `GET /healthz` answering `{ service: "orders", ok: true }` and logs `orders listens on <port>` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L20-L24]]. `bun test` needs no database or queue #[[file:quillfern-dev18-jdkql/quillfern-shop//README.md#L21-L22]]; the in-memory setup wires the real Orders routes, listeners and worker to memory tables and queue #[[file:quillfern-dev18-jdkql/quillfern-shop//test/shop-in-memory.ts#L45-L76]].

## Do not clean this up

- The two Basket calls and two empty checks in `placeOrder` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L28-L38]]: do not clean this up, because the GET checks total and island rule before the basket is consumed and the POST removes it so a simultaneous second request sees an empty basket; commit "A price that changed is shown before the order is taken"; Basket's comment #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L47-L49]].
- Polling in `onceOnly` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L14-L29]]: do not clean this up, because a double click with the same request id must wait and return the first order instead of making a second parcel (SHP-20, commit `1ee4b86`).
- Immediate `stock.to-release` only for a `refused` order #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L17-L20]]: do not clean this up, because for `checking` the hall's answer decides whether pieces were taken and sends the release when complete #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L9-L18]].
- `shipOrder` checks `shipped`, `paid`, then frost #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L11-L18]]: do not clean this up, because a repeat request on a shipped order must return it unchanged and send no second `order.shipped` even in frost, while a not-paid order is refused before frost ([Shipping an order](/.nexgile/features/shipping-an-order.md)).
- `stock.answered` sends `order.confirmed` again when already `confirmed` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L11-L19]]: do not clean this up, because a repeated hall answer must start the charge if the first message was lost; Payments ignores a second once a payment exists and is not waiting #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L46-L52]].
- `returnArrived` sends `return.arrived` only from `announced` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/returns.ts#L59-L65]]: do not clean this up, because two presses or two colleagues must produce one event; the row-locked `change` lets only one see `announced`.

## Decisions

- **Cancelling stops at the card charge.** `confirmed`, `paid`, `shipped` refuse with `already_paid` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L7-L14]]. SHP-18 comment (2025-05-20): the button is only until the card is charged because a charged cancelled order would need a refund and there was none then; a late paid answer now sends `payment.to-return` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L18]].
- **Another customer's order is not found.** 404 `not_found` unless owner, or colleague without customer header #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/who-asks.ts#L9-L20]]; SHP-29 comment (2025-07-02): "An order of somebody else is answered like one that does not exist." The desk reads but does not act: `ownOrder` needs `x-customer-id` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/who-asks.ts#L16-L20]].
- **Grace time is 1 minute.** Commit `b5036bb` (2026-09-09) changed default from 15 to 1 #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/settings.ts#L5]]; SHP-17 (done, 2026-09-09) asked one minute for the garden fair of 11 to 13 September 2026 and "Put it back to 15 minutes afterwards"; it is still 1 and `compose.yaml` sets 1 #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L22-L23]]. A person decides.
- **Islands and frost.** No live plants to postcodes starting 99 #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/address.ts#L18-L23]]; the island plant office requires a health certificate per parcel with live plants, 45 euros each, until a contract (SHP-27, 2025-09-12). Plants wait 1 December to 15 February UTC #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/frost.ts#L1-L5]]; commit `1bc93bc` "Parcels with plants stay here while it freezes".
- **A later card refusal keeps the first 24-hour deadline.** `waitsUntil` is set only when null #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L16]]; SHP-21: keep the order 24 hours, three tries in all with the first one.
- **Differences with the handbook (working material, last changed 2026-12-31).** Handbook / 11-cancel-and-change.md, "Cancel an order", says a customer can cancel until the order is shipped; code refuses from `confirmed` onward #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L7]]. Handbook / 10-after-the-order.md, "When something is missing", says the rest goes out and the customer pays only for what is in the parcel; code cancels the whole order #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L13-L20]]. A person decides each.

## Not known

- `services/orders/src/loyalty-points.ts` is not imported anywhere: one point per euro of goods, 100 points worth 5 euros, points of last year ending 31 March #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/loyalty-points.ts#L1-L20]]. Planned or to remove: product owner or team.
- Which part or person is meant to call `POST /orders/:id/shipped`: no page or job calls it #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L57-L60]]. Customer service or the team knows.
- How long orders, returns, request records and counters are kept outside this code: Orders deletes none and account deletion leaves orders #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L10]]; a `requests` row left with `orderId` null after a crash stays, making that request id wait about 10 seconds then get 503 #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L16-L20]]. Operations or the data-protection owner knows about cleanup and retention.

