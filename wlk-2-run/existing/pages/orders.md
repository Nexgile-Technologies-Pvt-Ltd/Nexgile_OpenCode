---
inclusion: manual
kind: system-design
scope: service
---

# Orders

## Responsibility

Orders turns a basket into an order and keeps it from placement through checking, charging, shipping, cancellation and return, holding order, return, request and counter records #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L1]]. It leaves pricing and vouchers to [Basket](/.nexgile/steering/design-basket-part.md), stock to [Catalogue](/.nexgile/steering/design-catalogue-part.md), cards and refunds to [Payments](/.nexgile/steering/design-payments-part.md), and customer emails to [Accounts](/.nexgile/steering/design-accounts-part.md). Rules stand on [Placing an order](/.nexgile/features/placing-an-order.md), [Paying for an order by card](/.nexgile/features/paying-for-an-order-by-card.md), [Cancelling an order](/.nexgile/features/cancelling-an-order.md) and [Returns and refunds](/.nexgile/features/returns-and-refunds.md).

## Interfaces

| Kind | What | Who uses it | Lines |
| --- | --- | --- | --- |
| Route | `GET /healthz` returns service name and `ok` | Health probes | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L20-L24]] |
| Route | `POST /orders` places an order; `x-customer-id` required, `x-request-id` makes retries return the first order | [Shop](/.nexgile/steering/design-shop-part.md) checkout | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L31-L37]] |
| Route | `GET /orders` lists orders, newest first, paged; customer sees own, colleague queries by `email` | Shop, [Desk](/.nexgile/steering/design-desk-part.md), Accounts | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L38-L44]] |
| Route | `GET /orders/:id` returns an order with its returns; another customer's order is not found | Shop, Desk | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L45-L48]] |
| Route | `POST /orders/:id/cancel` cancels; customer only | Shop | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L49-L52]] |
| Route | `PUT /orders/:id/address` changes address before the label; customer only | Shop | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L53-L56]] |
| Route | `POST /orders/:id/shipped` marks shipped; colleague only | No caller in repository | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L57-L60]] |
| Route | `POST /orders/:id/returns` announces a return; customer only | Shop | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L61]] |
| Route | `POST /returns/:id/arrived` records return in hall and starts refund; colleague only | Desk | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L62-L65]] |
| Event sent | `order.placed` | Accounts messages | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L47]] |
| Event sent | `order.to-check` | Catalogue stock | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L18]] |
| Event sent | `stock.to-release` | Catalogue stock | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L19]] |
| Event sent | `order.confirmed` | Payments | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L19]] |
| Event sent | `payment.to-return` | Payments | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L18]] |
| Event sent | `order.paid` | Accounts growers | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L19]] |
| Event sent | `order.cancelled` | Accounts messages, Payments | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L20]] |
| Event sent | `order.refused` | Accounts messages | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L21]] |
| Event sent | `order.shipped` | Accounts messages | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L18]] |
| Event sent | `return.arrived` | Payments, Catalogue | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/returns.ts#L65]] |
| Event listened | `stock.answered` | Catalogue | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L8]] |
| Event listened | `payment.answered` | Payments | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L11]] |
| Event listened | `return.refunded` | Payments | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/returns.ts#L69-L71]] |
| Schedule | Every 30 seconds: `submitted` past grace to `checking` plus `order.to-check`; `refused` past `waitsUntil` cancelled | Its worker | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L21-L24]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L10-L21]] |

## Data it owns

Four PostgreSQL tables: `orders`, `returns`, `requests`, `counters` #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L6-L9]], wired in `main.ts` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L14]]; the JSONB indexes on `orders` and `returns` serve field lookup #[[file:quillfern-dev18-jdkql/quillfern-shop//db/002-indexes.sql#L1-L2]].

- **`orders`**: order number as `id`, customer, email, times, status (`submitted`, `checking`, `confirmed`, `refused`, `paid`, `shipped`, `cancelled`), lines, sums, address, card reference, `waitsUntil`, `shippedAt`, history #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L21-L41]]. Status moves append their history entry through `moved` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L43-L45]].
- **`returns`**: `R-…` number, order, customer, email, time, status (`announced`, `arrived`, `refunded`), damage flag, picture address, lines, amount #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/returns.ts#L13-L25]]; created on announcement #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/returns.ts#L53-L55]], advanced on arrival and refund #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/returns.ts#L59-L71]].
- **`requests`**: request marks `{ id, orderId }` for `x-request-id`, `orderId` null while the first works #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L4-L8]]; kept after success, removed on failure #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L22-L29]].
- **`counters`**: one row per UTC year (`orders-<year>`) with last number #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order-number.ts#L9-L15]].

Concluded: nothing removes an order, return or counter; only a failed request mark is removed #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L27]], so records stay indefinitely.

## Depends on

- **Basket** (HTTP, `BASKET_URL`): `POST /orders` asks the priced basket, refuses empty or changed total, checks the address, then `POST /baskets/:id/ordered` takes the basket and marks its voucher #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L32-L38]]; Basket's refusals come in its words #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L19-L21]]. Slow or away: the HTTP client times out and answers `no_answer` 503 #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L8-L18]], no order stored; if Basket already consumed the basket at `/ordered`, the basket is gone and no order stored #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L47-L57]].
- **PostgreSQL** (`DATABASE_URL`): `change` locks the row, making status transitions safe #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L16-L22]]. Away: routes answer 500 `broken` and "Something went wrong on our side. Please try again." #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L34-L38]]; queue listeners retry with growing waits, keeping the message #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L29-L39]]; a failed worker round logs "the round of the worker failed" and retries next round #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L21-L23]].
- **Queue** (`QUEUE_URL`): carries every event; a list per topic and listener keeps messages until worked on #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L7-L15]], so work must stand being done twice #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L7-L10]]. Away: `send` throws. `placeOrder` saves before sending `order.placed` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L46-L47]] and the request mark is removed on failure #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L26-L29]], so the order exists without the event and a retry makes another order; a failed worker send is logged and retried next round #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L21-L23]].
- **Catalogue** via Queue: receives `order.to-check` and `stock.to-release`, answers `stock.answered` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L8-L21]]. Away: order stays `checking`, no timeout here. Missing lines cancel the whole order with "Sold out: …" #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L13-L15]]; cancellation during checking with nothing missing releases stock #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L9-L18]]. See [Orders being checked and confirmed](/.nexgile/features/orders-being-checked-and-confirmed.md).
- **Payments** via Queue: `order.confirmed` starts a charge; `payment.answered` makes the order `paid` or `refused`, a third refusal (`triesLeft` zero) cancels #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L10-L22]]; refused waits until `waitsUntil`, then the worker cancels #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L20]]; a paid answer after cancellation sends `payment.to-return` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L12-L18]]. Away: a `confirmed` order waits with no timer here; messages retry. See [Paying again after a refused card](/.nexgile/features/paying-again-after-a-refused-card.md) and [Getting a refund](/.nexgile/features/getting-a-refund.md).

## Settings

| Name | What it changes | Without it |
| --- | --- | --- |
| `GRACE_MINUTES` | Time to change one's mind before the order goes on #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/settings.ts#L4-L5]] | Built-in fallback; non-number or negative stops startup #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/settings.ts#L8-L14]] |
| `BASKET_URL` | Address of Basket #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L14]] | Service does not start #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/settings.ts#L2-L6]] |
| `DATABASE_URL` | PostgreSQL connection #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L13]] | Service does not start #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/settings.ts#L2-L6]] |
| `QUEUE_URL` | Queue connection #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L13]] | Service does not start #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/settings.ts#L2-L6]] |
| `PORT` | HTTP port #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L19]] | Service does not start #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L20-L21]] |

## Running it

Compose starts `bun services/orders/src/main.ts` on the shared Bun image #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L44-L47]]. It connects to PostgreSQL and the Queue, registers the three listeners, serves routes, then loops: round, sleep, log a failed round, repeat #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L13-L24]]. `GET /healthz` answers `{ service: 'orders', ok: true }` and startup logs `orders listens on <port>` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L20-L24]]; a failed round has only the log line.

`bun test` needs no database or queue #[[file:quillfern-dev18-jdkql/quillfern-shop//README.md#L21-L22]] #[[file:quillfern-dev18-jdkql/quillfern-shop//package.json#L7-L9]]; the harness wires real routes, listeners and worker to memory tables and queue #[[file:quillfern-dev18-jdkql/quillfern-shop//test/shop-in-memory.ts#L44-L75]]. Tests cover the flow, sold out, double click, price change, other customers #[[file:quillfern-dev18-jdkql/quillfern-shop//test/order.test.ts#L4-L56]], shipping and frost #[[file:quillfern-dev18-jdkql/quillfern-shop//test/shipping.test.ts#L5-L24]], cancellation, returns and addresses.

## Do not clean this up

- Stock release is split: `cancelOrder` sends `stock.to-release` only after `refused`; a cancellation during `checking` is released when `stock.answered` arrives and only if nothing was missing #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L18-L19]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L9-L18]]. Do not clean this up, because releasing during the count races the hall, and removing the answer path leaves taken pieces stuck; the remark says pieces come back with the hall's answer.
- `onceOnly` polls 100 times at 100 ms, then answers 503 `still_working` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L10-L29]]: do not clean this up, because a double click while the first request works must wait for the first order number (SHP-20).
- `nextOrderNumber` calls `counters.add` before `counters.change` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order-number.ts#L12-L15]]: do not clean this up, because `change` updates an existing row only and returns null on the first order of a year #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/table.ts#L13-L14]].
- A cancelled order keeps its status in `payment.answered` and then triggers `payment.to-return` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L12-L18]]: do not clean this up, because a card can be charged after cancellation; this sends the money back #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L19-L20]].
- `o.waitsUntil ?? …` keeps the first wait on later refusals #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L16]]: do not replace it, because the wait runs from the first refusal and the customer has three tries in all (SHP-21).

## Decisions

- Cancelling is refused at `confirmed`, `paid` or `shipped` with `already_paid` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L7-L14]]. SHP-18's comment says the button was added before refunds existed, so it stands only until the card is charged; the handbook page 11 (2026-12-31) still says until shipped.
- Only the customer cancels, changes the address or announces a return; the desk reads orders and marks returns arrived. The remark says the desk helps on the phone but does not do it for them #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/who-asks.ts#L16-L20]]; handbook page 20 agrees.
- Any missing line cancels the whole order with `Sold out: …` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L13-L15]]. Reason not known; handbook page 10 (2026-12-31) says the rest goes out.
- The grace time is a setting because SHP-17 shortened it for the garden fair and asked to restore it afterwards; the fallback was changed on 2026-09-09 and still stands short #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/settings.ts#L5]].
- Same `x-request-id` returns the first order #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L13-L29]]; SHP-20 says a slow double click produced two parcels.
- Plants are blocked from shipping in frost with code `frost` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/ship-order.ts#L14]]; the remark says plants freeze on the way #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/frost.ts#L1-L5]]. See [Shipping an order](/.nexgile/features/shipping-an-order.md).
- Refunds take the goods' voucher share rounded down and exclude delivery #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/refund-amount.ts#L4-L9]]. Reason not known. See [Getting a refund](/.nexgile/features/getting-a-refund.md).

## Not known

- Whether the short grace fallback should stay: SHP-17 asked to restore it after the fair, while the fallback and development setting stand short #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/settings.ts#L5]] #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L22-L23]]. The product owner can say.
- Whether a missing line should cancel the whole order: code does #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L13-L15]], handbook page 10 says the rest ships. Product owner and hall can decide.
- Whether cancellation should be allowed while the card is being charged (`confirmed`): SHP-18's reason predates refunds, the handbook says until shipped, and `payment.to-return` exists #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L12-L18]]. The product owner can say.
- Who calls `POST /orders/:id/shipped`: no caller in the repository and no desk button (interview 2026-12-31). Operations or the team can say.
- `loyalty-points.ts` defines points but nothing imports it #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/loyalty-points.ts#L1-L20]]; planned work or dead code is not known. The team can say.
- How long orders, returns and counters must be kept is not stated; nothing deletes them #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L14]]. The product owner or legal/tax contact can say.