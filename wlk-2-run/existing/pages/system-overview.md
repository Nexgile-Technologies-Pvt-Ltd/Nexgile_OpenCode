---
inclusion: manual
kind: system-design
scope: overview
---

# System overview

_The whole system at a glance: what it is for, the parts it is made of, and how they work together._

## Context

Quillfern sells plants, seeds, bulbs, garden tools and raised beds over the internet, with no shop with a door (Handbook, "1. Welcome", working material). Customers use **Shop**, a web application at its own address, to browse products, keep a basket, place and pay for orders by card, follow, change, cancel and send back orders, and manage an account #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/main.ts#L1-L6]]. Colleagues of customer service use **Desk**, a second web application with its own sign-in, to find orders, mark returned parcels as arrived, count the stock in the hall and read the messages sent to a customer #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/main.ts#L1-L7]]. Behind the two applications five services do the work — Accounts, Basket, Catalogue, Orders and Payments — over one PostgreSQL database and one Valkey queue #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L29-L51]]. Payments charges cards and makes refunds through Brackenpay, an outside system #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/main.ts#L1-L21]]; every email of the shop is written into a table in Accounts for the company's mail server to take #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L12-L21]]. The rules of what a customer sees and what the shop promises stand on the feature pages, such as [Placing and paying for orders](/.nexgile/features/placing-and-paying-for-orders.md), [Shopping basket and vouchers](/.nexgile/features/shopping-basket-and-vouchers.md), [Customer service desk](/.nexgile/features/customer-service-desk.md) and [Paying for an order by card](/.nexgile/features/paying-for-an-order-by-card.md).

## Parts at a glance

| Part | What it does |
| --- | --- |
| [Desk](/.nexgile/steering/design-desk-part.md) | The colleague's web application: signs in with the code of the desk and asks Orders, Catalogue and Accounts over HTTP; keeps no records of its own #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/main.ts#L1-L7]]. |
| [Shop](/.nexgile/steering/design-shop-part.md) | The web application customers see: pages for browsing, basket, checkout, orders, returns and an account, drawn from the five services and holding no business records #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/main.ts#L1-L6]]. |
| [Accounts](/.nexgile/steering/design-accounts-part.md) | Customers, sign-in, passwords, the last delivery address, and every email of the shop, including telling growers about paid plant sales #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/main.ts#L1-L16]]. |
| [Basket](/.nexgile/steering/design-basket-part.md) | Baskets and vouchers, and the goods, voucher and delivery price worked out on every read from today's Catalogue prices #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/main.ts#L1-L11]]. |
| [Catalogue](/.nexgile/steering/design-catalogue-part.md) | Products, their price today, search and the stock of the hall; answers whether an order's pieces are there over the queue #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/main.ts#L1-L14]]. |
| [Orders](/.nexgile/steering/design-orders-part.md) | Orders from placement through checking, charging and shipping to cancellation and return, with a worker round every 30 seconds #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L1-L24]]. |
| [Payments](/.nexgile/steering/design-payments-part.md) | Cards kept as Brackenpay tokens, charges with retries when Brackenpay is silent, paying again, and refunds #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/main.ts#L1-L21]]. |
| `packages/common` (no page yet) | Shared code of every part: records in PostgreSQL, the Valkey queue client, the HTTP neighbour, the router, money in cents, the clock and settings #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L14-L24]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L8-L23]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L7-L43]]. |
| `packages/pages` (no page yet) | Shared HTML of the two applications: an escaping template, the page layout, form and cookie helpers #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/html.ts#L1-L15]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/layout.ts#L28-L35]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/forms.ts#L10-L21]]. |

## How the most important requests go through it

### 1. Placing and paying for an order

1. **Shop** resolves the visitor on every request. With a `session` cookie it asks **Accounts** `GET /me` with `x-session`; when Accounts refuses or does not answer within ten seconds, the failure is swallowed and the person counts as not signed in #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L27-L35]]. Pages for customers only then send the browser to sign-in; other pages stay usable for a visitor #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L39-L40]].
2. `GET /checkout` asks **Basket** `GET /baskets/:id` for the priced basket; Basket asks **Catalogue** `GET /products/:id` for each line in parallel and counts goods, voucher and delivery anew with today's prices #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L18-L25]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L13-L16]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/priced-basket.ts#L16-L28]]. The page carries a fresh hidden `request` id and the `total` the customer saw #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L22-L24]].
3. `POST /checkout` first stores the card at **Payments** `POST /cards` with `x-customer-id`. Payments checks the number, expiry and code locally, then asks **Brackenpay** `/cards` to keep the card, and stores only Brackenpay's token and the last four digits #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L27-L32]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/routes.ts#L17-L23]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/card-check.ts#L19-L28]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/brackenpay.ts#L31-L35]]. A wrong card returns to checkout with the message; a Brackenpay that is away becomes 500 `broken`; in both cases no order is placed #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/brackenpay.ts#L24-L35]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L34-L37]].
4. Shop calls **Orders** `POST /orders` with email, address, `cardId`, `total` and the hidden id as `x-request-id` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L33]]. Orders refuses a call without `x-customer-id`; `onceOnly` gives a repeated `x-request-id` the first order, waits 100 times 100 ms while the first request works, then answers 503 `still_working` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L31-L37]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L13-L29]].
5. `placeOrder` checks the address (postcode of five digits among other fields), requires a card, asks Basket for the priced basket, refuses `empty_basket` and `price_changed`, refuses live plants to an island postcode with `no_plants_to_islands`, then asks Basket `POST /baskets/:id/ordered` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L28-L37]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/address.ts#L6-L23]]. Basket removes the basket and marks the voucher used inside the locked voucher row; when showing or marking fails it puts the basket back #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L47-L57]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/vouchers.ts#L34-L40]]. Concluded: if Orders fails after `/ordered` has answered, the basket is gone and the voucher is used; the Basket page names this as not decided. Orders then takes the next number `QF-<year>-<six digits>` from the locked yearly counter, saves the order as `submitted` with `graceUntil`, and sends `order.placed` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L39-L48]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order-number.ts#L9-L16]].
6. Shop saves the address at **Accounts** `PUT /me/address` last and redirects to the order page #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L34-L35]]. When Accounts refuses, the customer sees its words on checkout although the order exists; when Orders refuses, the customer sees its words and the card record stays at Payments.
7. **Orders** runs a round every 30 seconds: each `submitted` order past `graceUntil` moves to `checking` and sends `order.to-check` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L21-L24]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L10-L18]]. A failed round logs "the round of the worker failed" and is tried again next round #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/main.ts#L21-L23]].
8. **Catalogue** listens to `order.to-check` and answers `stock.answered`: `takeForOrder` takes all lines or none and remembers `takenBy[orderId]`, so a redelivered check takes nothing twice #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock-question.ts#L8-L11]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L25-L42]]. When the queue or Catalogue is away, the message stays in the queue and is retried after 1 s, doubling to 60 s #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L29-L39]].
9. **Orders** listens to `stock.answered`: a `checking` order with nothing missing moves to `confirmed` and sends `order.confirmed`; with missing lines it moves to `cancelled` with "Sold out: …" and sends `order.cancelled`; if the customer cancelled meanwhile and nothing is missing, it sends `stock.to-release` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L8-L21]].
10. **Payments** listens to `order.confirmed`: it creates the payment (`waiting`, try 1) when it does not know the order and charges Brackenpay `/charges` with the reference `${orderId}/${tries}`, the same on every retry of one try #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L36]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L46-L53]]. Paid or refused is saved and `payment.answered` is sent; refused carries Brackenpay's reason #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L29-L37]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/brackenpay.ts#L36-L39]]. When Brackenpay gives no answer, the payment stays `waiting` and is asked again after 1, 5 and 15 minutes by a loop every 15 seconds; after the last wait it is saved as `refused` with reason "The card service did not answer" #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L29-L32]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L38-L43]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/ask-again.ts#L4-L8]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/main.ts#L18-L21]].
11. **Orders** listens to `payment.answered`: `paid` moves the order to `paid` and sends `order.paid`; `refused` moves it to `refused` with `waitsUntil` 24 hours after the first refusal and sends `order.refused`, and on the last try (`triesLeft` 0) cancels it with "The card was refused three times"; the worker cancels a `refused` order past `waitsUntil` with "It was not paid within 24 hours" #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L10-L22]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L7]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L20]]. A `paid` answer for an order cancelled meanwhile sends `payment.to-return`, which Payments refunds in full #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L18]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L19-L20]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/refunds.ts#L13-L19]].
12. **Accounts** listens to five order and return events and writes one record per email into `messages`, reading it later through its outbox #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/on-events.ts#L5-L12]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L18-L22]]. On `order.paid` its `growers` listener posts to each grower only that grower's products, with product id and quantity and nothing about the customer: three tries of ten seconds, five seconds apart, and after failure an email to the desk #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/growers.ts#L15-L45]]. Concluded: nothing in this repository takes messages out of `messages`; the remark says the mail server of the company does #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L12]].

### 2. Sending something back and getting a refund

1. On the page of a shipped order, the customer submits `POST /orders/:id/return`; **Shop** sends `POST /orders/:id/returns` to **Orders** with `x-customer-id`, lines, damage flag and an optional picture sent as a `data:` address #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L49]] #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L77-L83]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/forms.ts#L1-L8]].
2. Orders' `announceReturn` refuses an unshipped order (`not_shipped`), damage reported later than 7 days or other returns later than 30 days (`too_late`), live plants unless damaged (`plants_stay`), a missing damage picture, and more pieces than are left; it computes the amount with `refundFor` and stores the return as `announced` with an id `R-…` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/returns.ts#L34-L56]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/refund-amount.ts#L4-L9]]. Orders also refuses a caller without a customer identity #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/who-asks.ts#L17-L20]].
3. A colleague on the order's page presses "The parcel is here"; **Desk** calls Orders `POST /returns/:id/arrived` with `x-colleague` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/pages/order.ts#L8-L23]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/who-asks.ts#L22-L26]].
4. Orders' `returnArrived` moves the return from `announced` to `arrived` and sends `return.arrived` once #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/returns.ts#L58-L67]].
5. **Payments** listens to `return.arrived`: it refunds the amount to the card through Brackenpay `/refunds` with the return id as reference, adds the amount to `refunded` and sends `return.refunded` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/refunds.ts#L5-L12]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/brackenpay.ts#L40-L43]]. When Brackenpay refuses a refund or there is no payment or card, the listener throws and the queue retries that message with growing waits, holding up that listener #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/refunds.ts#L6-L9]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L29-L39]].
6. **Catalogue** listens to `return.arrived` and puts the pieces back, except when the parcel is damaged or the product is a plant #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock-question.ts#L13-L20]].
7. **Accounts** writes the refund email from `return.refunded`, and **Orders** moves the return to `refunded` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/on-events.ts#L11]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/returns.ts#L69-L71]].

### 3. Browsing products and filling a basket

1. `GET /` first resolves the visitor as above, then **Shop** asks **Catalogue** `GET /products` with the filters, search word and page #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L23-L36]] #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/browse.ts#L17-L38]]. Catalogue reads all products and all stock and answers one page of twelve; a search shorter than two letters is 400 `wrong_input`, which Shop catches and shows as an empty result with the message #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/routes.ts#L25-L30]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/shown-product.ts#L17-L23]] #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/browse.ts#L20-L24]]. Any other refusal shows Shop's error page: 404 "Not found" or "That did not work" with the message and status; an unexpected error reaches the router's 500 `broken` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L26-L34]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L34-L37]].
2. "Add to basket" posts `POST /products/:id`; Shop calls **Basket** `POST /baskets/:id/lines`, and Basket asks Catalogue for the product before writing the line #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/product.ts#L21-L25]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L23-L27]]. If Catalogue is away or slow, nothing is stored and the form returns with Basket's 503 `no_answer` message #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L8-L21]] #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L17-L20]].
3. `GET /basket` reads `GET /baskets/:id`; Basket asks Catalogue once per line in parallel and answers the priced basket #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/basket.ts#L13-L23]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L13-L16]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/priced-basket.ts#L16-L27]].

Concluded: baskets of customers and of visitors are the same records; the id is the customer's id when signed in, and a `visitor-…` token from a cookie otherwise #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L27-L35]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/basket.ts#L9-L14]].

## Services

```component
name: Desk
kind: application
responsibility: The desk of customer service
code: apps/desk
depends_on:
  - Catalogue: products, stock
  - Orders: orders, returns
  - Accounts: messages
```

```component
name: Shop
kind: application
responsibility: The shop as customers see it
code: apps/shop-web
depends_on:
  - Catalogue: products
  - Basket: baskets
  - Orders: orders
  - Payments: cards, payments
  - Accounts: password, sessions
```

```component
name: Accounts
kind: service
responsibility: Customers, sign-in, and every email of the shop
code: services/accounts
depends_on:
  - Queue: order placed, order cancelled
  - PostgreSQL: messages, growers, accounts
  - Orders: orders
```

```component
name: Basket
kind: service
responsibility: Baskets, vouchers, the price of the delivery
code: services/basket
depends_on:
  - PostgreSQL: baskets, vouchers
  - Catalogue: products
```

```component
name: Catalogue
kind: service
responsibility: Products, prices, search, stock
code: services/catalogue
depends_on:
  - Queue: order to check, stock answered
  - PostgreSQL: products, stock
```

```component
name: Orders
kind: service
responsibility: Orders until they are shipped, cancelled or sent back; a round every 30 seconds
code: services/orders
depends_on:
  - Queue: stock to release, order cancelled
  - PostgreSQL: orders, returns, counters
  - Basket: baskets
```

```component
name: Payments
kind: service
responsibility: Cards, payments and refunds, through Brackenpay
code: services/payments
depends_on:
  - Queue: payment answered, order confirmed
  - PostgreSQL: payments, cards
  - Brackenpay: payments, cards
```

## Data stores

```component
name: PostgreSQL
kind: store
responsibility: Database
```

```component
name: Queue
kind: store
responsibility: Messages between parts
```

## Outside systems

```component
name: Brackenpay
kind: outside
```

## What it stands on

- **Language and runtime.** TypeScript on Bun, one repository for everything; every program runs in the image `oven/bun:1.4.5-slim` with the repository mounted read-only at `/shop` #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L4-L7]]. TypeScript is strict and emits nothing (`noEmit`) #[[file:quillfern-dev18-jdkql/quillfern-shop//tsconfig.json#L2-L14]]; the package `quillfern-shop` is version 4.2.0 #[[file:quillfern-dev18-jdkql/quillfern-shop//package.json#L2-L3]].
- **Web.** No web framework: a small `Router` class over `Bun.serve` matches routes in order, answers JSON, and turns `Refused` or any other error into a JSON answer #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L16-L42]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L20-L24]]. Pages are built with an escaping `html` template and one shared HTML layout #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/html.ts#L1-L15]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/layout.ts#L28-L35]].
- **Data.** PostgreSQL 16 (`postgres:16-alpine`) holds every record in JSON-document tables (`id text primary key`, `data jsonb`, `made_at timestamptz`) created from `db/001-tables.sql` on first start #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L29-L33]] #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L1-L16]]; five tables have a GIN index on their JSON values #[[file:quillfern-dev18-jdkql/quillfern-shop//db/002-indexes.sql#L1-L5]]. Valkey 8 (`valkey/valkey:8-alpine`) with `--appendonly yes` holds the queue #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L34-L37]]. Bun's own clients are used: `new SQL(...)` for PostgreSQL and `RedisClient` from `bun` for Valkey #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L1-L13]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L1-L20]]; passwords go through `Bun.password.hash` and `Bun.password.verify` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/passwords.ts#L5-L10]].
- **Tests and running.** `bun test` drives the real routes and listeners over in-memory tables, an in-memory queue, a hand-set clock and the made-up Brackenpay, needing neither database nor queue #[[file:quillfern-dev18-jdkql/quillfern-shop//package.json#L8]] #[[file:quillfern-dev18-jdkql/quillfern-shop//README.md#L21-L22]] #[[file:quillfern-dev18-jdkql/quillfern-shop//test/shop-in-memory.ts#L44-L75]]. `docker compose up` starts PostgreSQL, Valkey, the seed job, a made-up Brackenpay and the seven programs #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L28-L51]]; the seed fills an empty database once and leaves a filled one as it is #[[file:quillfern-dev18-jdkql/quillfern-shop//tools/seed.ts#L46-L63]].

## Rules that hold everywhere

- **How parts speak over HTTP.** Every call between parts goes through `neighbour`: JSON, a wait of at most ten seconds, and a network error or timeout becomes `Refused('no_answer', "A part of the shop (<name>) does not answer at the moment. Please try again in a minute.", 503)`; a refusal is passed on with its own code, message and status #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L3-L21]]. Shop uses it for the five services #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/services.ts#L13-L19]], Desk for three #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/main.ts#L7]], and Orders for Basket #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L32-L37]].
- **How events travel.** The event names, payloads and the allowed topic/listener pairs are fixed in one list in `packages/common`, and the queue refuses any other pair #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L10-L45]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/queue.ts#L10-L12]]. Each topic and listener has its own list; a message waits in a `doing` list and is removed only after the work succeeded, so every listener must stand being done twice; a failure is retried after 1 s with a wait doubling up to 60 s #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L7-L39]]. Orders sends `order.placed` after saving the order #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L46-L47]]; Catalogue sends `stock.answered` after taking or giving back pieces #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock-question.ts#L8-L11]].
- **Refusals and unexpected errors.** A refusal is `{ code, message }` with an HTTP status and is shown to people in the same words #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/refused.ts#L1-L14]]. The shared router answers a `Refused` with its code, message and status, logs any other error with `console.error`, and answers 500 `{ code: 'broken', message: 'Something went wrong on our side. Please try again.' }` or 404 `no_such_page` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L34-L40]]. Both applications show a refusal's own message: Shop as an error page or back on the form #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L28-L33]], Desk on the page "That did not work" #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/routes.ts#L26-L31]].
- **Money.** All amounts are whole cents (`Cents`), written as "12.50 €", and a share is rounded to a whole cent #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/money.ts#L1-L12]]. Concluded: no part calculates money in floating units; Basket prices every read from Catalogue's cents #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/priced-basket.ts#L17-L27]], Orders' refund amount is in cents rounded down #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/refund-amount.ts#L4-L9]], and delivery prices are constants in cents #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/delivery-price.ts#L3-L11]].
- **Time.** Parts take a `Clock`; production passes `realClock` and tests a `handClock` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/clock.ts#L6-L21]], as Catalogue and Accounts do in their entry points #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/main.ts#L14]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/main.ts#L12]]. Dates are ISO strings and day boundaries compare UTC strings: an offer's last day #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/price.ts#L5-L8]], a voucher's last day #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/vouchers.ts#L23]], the frost months #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/frost.ts#L1-L5]], the order's year #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order-number.ts#L9-L16]].
- **Records.** Every table holds one JSON document per id, with `made_at` #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L1-L16]], reached only through the shared `Table` interface: `change` locks the row `for update`, `add` fails when the id exists, `remove` returns the record so only one caller gets it #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/table.ts#L5-L16]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L7-L24]]. Orders uses `add` on `requests` so a retried checkout returns the first order #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/once-only.ts#L13-L29]]; Accounts uses `add` on `emails` so one address has one account #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/register.ts#L14-L23]].
- **Who may do what.** Identity is established in the two applications and passed in headers. Shop names the customer in `x-customer-id` and sends `x-session` to Accounts #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L27-L37]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L24-L28]]; Desk proves its colleague with a signed `colleague` cookie keyed with `DESK_CODE` and sends `x-colleague` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/colleague.ts#L15-L27]] #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/routes.ts#L20-L27]]. Orders answers another customer's order as not found and lets only the customer cancel, change the address or announce a return #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/who-asks.ts#L9-L26]]; Payments checks the customer of cards and payments #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/routes.ts#L9-L13]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/routes.ts#L24-L27]]; Accounts answers 404 on messages without `x-colleague` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L58-L61]]. Cookies are `HttpOnly`, `SameSite=Lax`, `Path=/` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/forms.ts#L21]]. Concluded: the services trust these plain headers and check no signature themselves; they rely on being reached only inside the compose network.
- **Settings, secrets, what is never logged.** Settings come from the environment through `setting()`, which stops a part when a value is missing or empty; settings that hold secrets are referred to by name only: `DATABASE_URL`, `QUEUE_URL`, `BRACKENPAY_KEY`, `DESK_CODE` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/settings.ts#L1-L14]] #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L8-L23]]. Card numbers are never kept: Payments stores Brackenpay's token and the last four digits #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/payment.ts#L3-L9]]. A password is stored only as a hash #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/passwords.ts#L5-L10]], and an account is shown to pages as id, email, name and address only #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L41-L42]]. Nothing logs a request or a body; only an unexpected error or a failed queue retry is printed #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L34-L37]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L35-L37]].
- **Health and startup.** Every part answers `GET /healthz` with `{ service, ok: true }`, registered by the shared `serve`, which reads `PORT` and logs "<name> listens on <port>" #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L20-L24]]; the answer proves neither PostgreSQL nor the queue is reachable. Every program in compose waits for the seed job to complete and the queue to be healthy #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L24-L26]].

## Decisions

- **Two applications and five services in one repository, over one PostgreSQL and one Valkey queue.** The queue and the shared `connected()` helper came in on 2025-01-17 in commit `36a2273` ("A queue between the services"); nothing says why the system is split this way #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L44-L51]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L10-L45]]. Reason not known.
- **Money in whole cents and one clock for every part.** Remark: "Amounts are whole cents, so that nothing is lost by rounding"; commit `acf2c619` (2025-01-13, "Money in whole cents, and one clock for everybody") #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/money.ts#L1-L7]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/clock.ts#L6-L11]].
- **Every table is a list of JSON documents with an id.** Remark: "Each service keeps its records in tables of its own. A record is one JSON document with an id." Reason not known #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L1-L16]].
- **A queue message is removed only after the work succeeded**, because a service that ends in the middle must find the message again when it starts, so each piece of work has to stand being done twice; remark and commit `36a2273` (2025-01-17) #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L7-L39]].
- **Calls between parts wait at most ten seconds and answer `no_answer` 503, and a refusal keeps its words.** Remark: "What it refuses is refused here in the same words"; commit `7bac6a5` (2025-01-15, "Routes, and words for what somebody may not have"). Reason beyond the remark not known #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L3-L21]].
- **Refusals are shown to people as they are; any other error is hidden behind one sentence.** Remarks: "The words are shown to them as they are" and the router's 500 answer "Something went wrong on our side. Please try again." #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/refused.ts#L1-L6]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L34-L38]].
- **Card numbers stay at Brackenpay; Payments keeps only a token and the last four digits.** Remark: "Its number stays at Brackenpay, which gives us a token for it." Reason not known #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/payment.ts#L3-L9]].
- **Emails are kept in Accounts' `messages` table as an outbox and read there by the desk.** The remark says the mail server of the company takes them from there; why they are not sent directly is not stated #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L12-L22]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L58-L61]].
- **Forms answer with 303 to a GET page, carrying the reason in `message`**, so that Reload does not send the form again; remark and use in both apps #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/forms.ts#L10-L14]] #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L17-L20]] #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/routes.ts#L43-L45]].
- **The desk is its own application with one shared code of the desk and a signed cookie that lasts one day.** Remark: "Everybody at the desk knows the code of the desk, and says who they are"; the handbook (page 20, working material) says the desk has its own address; why it is separate is not stated #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/colleague.ts#L15-L27]].
- **A signed-in customer stays signed in for 21 days**, in Accounts' session and in the Shop's cookie: commit `7fae0e5` (2026-03-05, "People stay signed in for three weeks, not two"); no further reason is given #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L5-L6]] #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L23-L25]].
- **On a developer's machine a made-up Brackenpay stands in**, so nobody pays with a real card there; the remark says so #[[file:quillfern-dev18-jdkql/quillfern-shop//tools/made-up-brackenpay.ts#L1-L10]] #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L44]].

## Not known

- Why the system is split into these two applications and five services, and why records are JSON documents in one PostgreSQL and events on a Valkey queue: no remark, commit, ticket or document gives a reason. The team that built the services or the product owner may know.
- Which program takes the emails out of Accounts' `messages` table and sends them, and how: nothing in this repository does. Operations, who run the mail server, may know #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L12-L22]].
- Who or what calls Orders' `POST /orders/:id/shipped`, and how an order comes to be shipped in practice: no caller in the repository and no page of the desk does it. The team of Orders and the desk may know #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L57-L60]] #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/routes.ts#L34-L39]].
- Whether anything outside the repository calls `GET /healthz`: compose defines a healthcheck only for the database and the queue, none for the five services or the two applications. Whoever runs the deployment may know #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L29-L51]].
- What removes old records: messages, ended sessions, expired reset links, payments, cards and the `takenBy` entries of shipped orders stay forever in the code; whether a job outside does it is not known. Operations and the product owner may know #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L18-L22]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/payment.ts#L3-L26]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L44-L52]].
- What Brackenpay does with a charge it never answered: the handbook (page 9, working material) says such a charge is taken back, while Payments stops asking and marks it refused. The owner of the Brackenpay integration may know #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/charge-order.ts#L38-L43]].
- Where the handbook (working material) and the code differ, the code is what runs: the handbook promises free delivery from 40 euros (the code starts it at 50 #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/delivery-price.ts#L3]]) and payment by invoice (no invoice route, table or event is in the payments code #[[folder:quillfern-dev18-jdkql/quillfern-shop//services/payments/src]]); it says a basket is emptied after 30 days (nothing does #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L47-L57]]) and that the rest of an order ships when a line is missing (the whole order is cancelled #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L13-L15]]). These differences are named on the part pages; the product owner decides.
