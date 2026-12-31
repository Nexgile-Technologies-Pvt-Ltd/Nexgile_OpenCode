---
inclusion: manual
kind: system-design
scope: service
---

# Basket

## Responsibility

Basket keeps what a customer has put in a basket and which voucher they chose, and works out the goods, the voucher and the delivery every time the basket is read, using today's prices from Catalogue #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/priced-basket.ts#L16-L28]]. The rules of amounts, vouchers and delivery are on [Shopping basket and vouchers](/.nexgile/features/shopping-basket-and-vouchers.md), [Voucher codes](/.nexgile/features/voucher-codes.md), [Delivery areas, times and prices](/.nexgile/features/delivery-areas-times-and-prices.md) and [Raised beds and cold frames by truck](/.nexgile/features/raised-beds-and-cold-frames-by-truck.md).

It does not keep products, prices or stock (Catalogue), check whether an address may receive live plants, compare the total the customer saw, or store the order (Orders), or charge a card (Payments) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L32-L47]].

## Interfaces

All routes answer JSON; refusals use the shared router with `code`, `message` and a status #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L31-L38]].

| What | Who uses it | Where |
| --- | --- | --- |
| `GET /baskets/:id` — the priced basket | Shop basket and checkout pages #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/basket.ts#L14]] #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L20]]; Orders before ordering #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L33]] | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L22]] |
| `POST /baskets/:id/lines` `{productId, quantity}` — adds to a line | Shop product page, "Add to basket" #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/product.ts#L23]] | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L23-L27]] |
| `PUT /baskets/:id/lines/:productId` `{quantity}` — sets the number; zero takes the line out | Shop basket page #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/basket.ts#L26]] | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L28-L31]] |
| `POST /baskets/:id/voucher` `{code}` — puts a voucher on the basket | Shop basket page #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/basket.ts#L32]] | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L32-L39]] |
| `DELETE /baskets/:id/voucher` — takes the voucher off | Shop basket page #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/basket.ts#L32]] | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L40]] |
| `POST /baskets/:id/merge` `{visitorId}` — joins a visitor's basket into a customer's | Shop after sign-in or registration #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L21]] | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L41-L46]] |
| `POST /baskets/:id/ordered` — hands the basket to an order, empties it and uses the voucher | Orders when placing an order #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L37]] | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L47-L57]] |
| `GET /healthz` — `{service: 'basket', ok: true}` | Anyone checking whether the service is up | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L20-L24]] |

Basket sends and listens to no event on the Queue and has no schedule.

## Data it owns

Basket writes two tables of PostgreSQL, each one JSON document per id #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L4-L5]].

- `baskets`: id, `lines` (product id and quantity) and `voucher` (code or null) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/basket.ts#L9-L14]]. The id is the customer's id or a visitor's id from the Shop's cookie #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/basket.ts#L9]] #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L31-L34]]. A basket is removed when it is ordered #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L47-L49]] and a visitor's basket is removed after a merge #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L43-L44]]; nothing else removes it, so it stays otherwise.
- `vouchers`: id (the code in capitals), `worth` (a share or an amount), `from`, `until` and `usedBy` (customer ids) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/vouchers.ts#L6-L16]]. The seed fills them #[[file:quillfern-dev18-jdkql/quillfern-shop//tools/seed.ts#L52]]; Basket only adds a customer to `usedBy` when an order is placed #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/vouchers.ts#L34-L40]]. No route creates or changes a voucher.

## Depends on

- **Catalogue**: every read of a basket asks `GET /products/:id` once per line, in parallel, for name, category, today's price, stock and whether it is bulky, and adding a line asks first whether the product exists #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L13-L16]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L25]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L13-L16]]. While Catalogue is away, the call waits up to 10 seconds and then throws `no_answer` with status 503, and the caller gets that code and message #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L8-L20]]. Adding a line and putting a voucher on ask Catalogue before writing, so nothing is stored #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L23-L27]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L32-L39]]. Setting a line, taking a voucher off and merging write first and ask Catalogue afterwards, so the change stays stored while the caller gets 503; a merge then still has the visitor's basket, because it is removed only after the answer #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L17-L20]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L40-L46]]. In `/ordered` a failure puts the basket back before the error goes on #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L50-L57]]. Concluded: a line whose product Catalogue no longer knows makes the whole read fail with Catalogue's `not_found` 404, because the shared client passes a refusal's code, message and status on #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L19-L20]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/routes.ts#L32]].
- **PostgreSQL**: the two tables above. If it does not answer, the call throws, and the shared router answers 500 with code `broken` and "Something went wrong on our side. Please try again." #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L34-L38]]. Nothing here tries again.
- **Queue**: `connected()` builds a queue client from the setting, but Basket never sends or listens; no message can wait here for later #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L15-L18]].
- **Orders** is a caller, not a dependency. Concluded: the basket is removed and the voucher marked used inside `/ordered` before Orders stores the order, so a failure in Orders after that leaves no basket and a used voucher, and nothing here gives them back #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L47-L57]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L37-L47]].

## Settings

A missing setting stops the service from starting #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/settings.ts#L1-L6]].

| Setting | What it changes | Without it |
| --- | --- | --- |
| `PORT` | the port the HTTP server listens on #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L20-L23]] | does not start |
| `DATABASE_URL` | the PostgreSQL connection for `baskets` and `vouchers` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/main.ts#L10-L11]] | does not start |
| `QUEUE_URL` | read to build the queue client, which Basket does not use #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L15-L18]] | does not start |
| `CATALOGUE_URL` | the base address of Catalogue #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/main.ts#L11]] | does not start |

Basket reads no other setting; its clock is the system clock #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/main.ts#L11]].

## Running it

- Started as `bun services/basket/src/main.ts` by the `basket` service of `compose.yaml`, which publishes no port and waits for the seed and the queue to be ready #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L24-L26]] #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L46]]. It works when `GET /healthz` answers #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L22]].
- Tested with `bun test` from the repository root, which needs neither the database nor the queue #[[file:quillfern-dev18-jdkql/quillfern-shop//README.md#L21-L22]]. The basket, voucher and delivery tests use the functions directly or the in-memory shop, where the real routes run on in-memory tables and a hand-set clock #[[file:quillfern-dev18-jdkql/quillfern-shop//test/shop-in-memory.ts#L44-L65]] #[[file:quillfern-dev18-jdkql/quillfern-shop//test/basket.test.ts#L9-L33]] #[[file:quillfern-dev18-jdkql/quillfern-shop//test/vouchers.test.ts#L8-L29]] #[[file:quillfern-dev18-jdkql/quillfern-shop//test/delivery-price.test.ts#L8-L16]].

## Do not clean this up

- In `/ordered` the basket is removed before it is shown, with a fallback to an empty basket of the same id, and put back when showing or marking the voucher fails #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L47-L57]]. Do not clean this up, because the remark says that of two requests at the same time one gets the basket and the other an empty one; the table's remove guarantees that only one caller receives the record #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/table.ts#L15]].
- A voucher is checked twice: `whyNot` before the order and `usedBy` again inside `markUsed`, in a locked read of the record #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/vouchers.ts#L34-L40]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L16-L22]]. Do not clean this up, because the second check inside the lock is what refuses a second order using the same voucher at the same moment with `voucher_used` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L52]].
- `added` checks the typed quantity before adding it to what is already there, and `withQuantity` checks the sum again #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/change-basket.ts#L21-L24]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/change-basket.ts#L5-L9]]. Do not clean this up: Concluded from the arithmetic, without the first check a negative quantity would pass the second one and lower an existing line instead of being refused.

## Decisions

- Free delivery starts at 50 euros instead of 40 from 1 May 2025, because Dapplepost had become more expensive (ticket SHP-16, comment of 28 April 2025; commit `9089bb37` of the same day) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/delivery-price.ts#L3]].
- A voucher is never worth more than the goods, after a voucher of 5 euros made a 2.40-euro bag of carrots cost less than nothing (ticket SHP-14; commit `a1fc8065`, 27 March 2025) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/vouchers.ts#L29-L32]].
- Merging two baskets keeps the larger number of pieces and not their sum, after someone signed in and had five ferns instead of four (ticket SHP-12, comment of 4 March 2025; commit `7b6e23c5`) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/merge-baskets.ts#L3-L10]]. The merge exists because people filled a basket first and signed in at the checkout, and found it empty (ticket SHP-11, 17 February 2025) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L41-L46]].
- A voucher is used up when the order is placed, not when it is typed into the basket (ticket SHP-13, 14 March 2025) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/vouchers.ts#L34-L40]].
- At most 20 pieces of one product, raised from 10 on 24 June 2025 (commit `3b7c4b9f`). Reason not known #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/limits.ts#L1-L2]].

## Not known

- The handbook, page 6 "How long it stays" (working material), says a basket is kept for 30 days after the last change and then emptied; no code does this. The team or the owner of the handbook can say which should hold.
- Vouchers' last day is compared with the date in UTC #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/vouchers.ts#L23]]; whether a voucher is meant to end at midnight UTC or at another time, the team has to say. The same for the order in which the reasons for refusal are chosen (unknown, ended, used, too little goods) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/vouchers.ts#L22-L25]].
- On a merge the customer's voucher wins over the visitor's #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/merge-baskets.ts#L10]]; no remark, ticket or handbook says why. Reason not known.
- How a voucher is added or changed in a running shop: there is no route, only the seed #[[file:quillfern-dev18-jdkql/quillfern-shop//tools/seed.ts#L52]]. Operations can say.
- What should happen when Orders fails after `/ordered` has emptied the basket and used the voucher is not stated #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L47-L57]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L37-L47]]. Orders and the team can say.