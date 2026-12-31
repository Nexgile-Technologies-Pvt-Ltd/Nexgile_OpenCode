# Shop

## Responsibility

The Shop is the website customers see: HTML pages for browsing, the basket, checkout, orders, sign-in and the account, and one call to a service per form #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L36-L61]]. It holds none of the shop's rules: products, prices and stock stay with Catalogue, baskets and vouchers with Basket, orders with Orders, cards with Payments, customers and sessions with Accounts, all asked over HTTP #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/services.ts#L13-L19]]. It does not serve the desk; that is [Desk](/.nexgile/steering/design-desk-part-2.md).

## Interfaces

Routes are registered in `shopRoutes` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L23-L63]].

| Route | What it is, and its feature | Who calls it | Lines |
| --- | --- | --- | --- |
| `GET /` | List with search, four filters, pages — [Finding products](/.nexgile/features/finding-products.md) | Browser | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/browse.ts#L17-L38]] |
| `GET /products/:id` | One product — [Viewing product details](/.nexgile/features/viewing-product-details.md) | Browser; back-in-stock email | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/product.ts#L10-L19]] |
| `POST /products/:id` | Add pieces to the basket | Browser | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/product.ts#L21-L25]] |
| `POST /products/:id/waiting` | Tell me when it is back — [Waiting for a sold-out product](/.nexgile/features/waiting-for-a-sold-out-product.md) | Browser | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/product.ts#L27-L31]] |
| `GET /basket` | Pieces, voucher, sums — [Shopping basket and vouchers](/.nexgile/features/shopping-basket-and-vouchers.md) | Browser | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/basket.ts#L13-L23]] |
| `POST /basket/:id` | Change pieces of a product | Browser | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/basket.ts#L25-L28]] |
| `POST /basket-voucher` | Put a voucher code in or take it out | Browser | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/basket.ts#L30-L34]] |
| `GET /checkout` | Checkout form — [Placing an order](/.nexgile/features/placing-an-order.md) | Signed-in customer | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L18-L25]] |
| `POST /checkout` | Card, order, address — [Paying for an order by card](/.nexgile/features/paying-for-an-order-by-card.md) | Signed-in customer | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L27-L36]] |
| `GET /orders` | Orders, ten a page — [Viewing my orders](/.nexgile/features/viewing-my-orders.md) | Signed-in customer | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L48-L55]] |
| `GET /orders/:id` | One order, history, returns, allowed forms — [Following and changing orders](/.nexgile/features/following-and-changing-orders.md) | Signed-in customer | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L34-L46]] |
| `POST /orders/:id/cancel` | Cancel — [Cancelling an order](/.nexgile/features/cancelling-an-order.md) | Signed-in customer | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L57-L61]] |
| `POST /orders/:id/address` | New address — [Changing the delivery address](/.nexgile/features/changing-the-delivery-address.md) | Signed-in customer | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L63-L67]] |
| `POST /orders/:id/pay` | Pay again — [Paying again after a refused card](/.nexgile/features/paying-again-after-a-refused-card.md) | Signed-in customer | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L69-L75]] |
| `POST /orders/:id/return` | Send back, with picture — [Sending goods back](/.nexgile/features/sending-goods-back.md), [Reporting damaged goods](/.nexgile/features/reporting-damaged-goods.md) | Signed-in customer | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L77-L83]] |
| `GET`/`POST /sign-in` | Sign-in form and submit — [Signing in to a customer account](/.nexgile/features/signing-in-to-a-customer-account.md) | Browser | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L10-L24]] |
| `GET`/`POST /register` | Form and submit — [Creating an account](/.nexgile/features/creating-an-account.md) | Browser | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L14-L25]] |
| `GET /account`, `POST /sign-out`, `POST /account/delete` | Account, sign out, delete — [Managing a customer account](/.nexgile/features/managing-a-customer-account.md), [Deleting an account](/.nexgile/features/deleting-an-account.md) | Signed-in customer | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L27-L45]] |
| `GET`/`POST /password` | Forgot-password form, send link — [Resetting a forgotten password](/.nexgile/features/resetting-a-forgotten-password.md) | Browser | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L47-L52]] |
| `GET`/`POST /password/new` | Form and submit of a new password | Browser; reset email | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L54-L61]] |
| `GET /healthz` | `{ service: 'shop', ok: true }` | Health check | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L20-L24]] |

No queue message or event comes in: the app registers HTTP routes and no listener #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/main.ts#L1-L6]]. Two email links from Accounts lead into the Shop: `/products/:id` and `/password/new?token=…` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/texts.ts#L19-L21]].

Every route is wrapped: a `Refused` from a service is shown in its own words; a POST goes back to the referring page with `?message=`, a GET shows "Not found" (404) or "That did not work" with the service's status #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L25-L41]]. Other errors become the router's 500 JSON #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L34-L40]].

## Data it owns

No table, no store; it opens no database #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/main.ts#L1-L6]]. Two cookies in the browser, both `Path=/; HttpOnly; SameSite=Lax` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/forms.ts#L21]]:

| Cookie | Holds | Stays |
| --- | --- | --- |
| `basket` | id `visitor-…` of the basket of somebody not signed in | 365 days #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L21-L34]] |
| `session` | token of a sign-in session | 21 days; 0 days (removed) on sign-out and delete #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L36-L45]] |

While signed in, the basket id is the customer id and the `basket` cookie is not read #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L21-L34]]. The checkout form holds a hidden id made per page (`newId()`) and sent as `x-request-id` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L23]].

## Depends on

`neighbour` waits at most 10,000 ms per call; a timeout or failed connection becomes a refusal `no_answer`, status 503, message "A part of the shop (`<name>`) does not answer at the moment. Please try again in a minute." #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L8-L18]]. A refusal from the service keeps its code, message and status #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L19-L20]].

- **Accounts:** `GET /me` with `x-session` on every request #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L27-L31]]. If Accounts fails or refuses, the error is swallowed and the person is treated as a visitor: the page opens, the menu shows Sign in, the basket id falls to the `basket` cookie #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L21-L34]]. Sign-in, register, sign-out, delete and the password forms are POSTs and go back with the reason #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L18-L61]]. If the basket merge after sign-in fails, the redirect that sets the session cookie is never sent, so the browser stays signed out although Accounts made a session #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L20-L22]].
- **Catalogue:** list, product, waiting list #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/browse.ts#L17-L24]] #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/product.ts#L10-L31]]. A `wrong_input` refusal on the list becomes the page's message with an empty result #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/browse.ts#L20-L24]]. While away: GET shows the error page, POST goes back with the message #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L30-L32]].
- **Basket:** basket, pieces, voucher, adding, merging at sign-in #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/basket.ts#L13-L34]]. While away: GET error page, POST back with message #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L30-L32]].
- **Orders:** order, list, cancel, address, returns #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L34-L83]]. Same while away. Concluded: checkout makes the card before the order #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L32-L34]], so an order that Orders refuses leaves a card at Payments; an address update that Accounts refuses after the order leaves an order placed but shows the error on the checkout page.
- **Payments:** card at checkout, new card and `POST /payments/:id/again` when paying again #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L69-L75]]. Same while away. The neighbour is named `cards`, so the message names cards #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/services.ts#L17]].
- **Pages, Common:** in-process: layout, HTML, form and cookie helpers #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/show.ts#L1-L10]]; `serve`, `Router`, `neighbour`, `setting`, `Refused` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/main.ts#L2-L3]].

## Settings

All six are required; a missing one stops the start with "<NAME> is not set" #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/settings.ts#L2-L6]].

- `PORT`: listen port; compose sets 3000 #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L21]].
- `CATALOGUE_URL`, `BASKET_URL`, `ORDERS_URL`, `PAYMENTS_URL`, `ACCOUNTS_URL`: base addresses of Catalogue, Basket, Orders, Payments, Accounts; compose sets each to the service of that name #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/services.ts#L13-L19]] #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L9-L16]].

No other setting is read; the 10,000 ms wait is a constant of Common #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L8]].

## Running it

- **Start:** `bun apps/shop-web/src/main.ts` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/main.ts#L6]], as compose service `shop` after `seed` finished and `queue` is healthy #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L4-L26]] #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L50]].
- **Published:** host `127.0.0.1:8800` (or `SHOP_PORT`) to container port 3000 #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L50]]. `docker compose up` starts it; `bun test` needs neither database nor queue #[[file:quillfern-dev18-jdkql/quillfern-shop//README.md#L21-L22]].
- **Shows it works:** `GET /healthz` answers `{ service: 'shop', ok: true }` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L20-L24]]. compose has no healthcheck for `shop` #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L50]].
- **Tests:** `shopRoutes` driven with five in-memory services by a browser that follows redirects and keeps cookies: list, product, basket, register, checkout, order, cancel, a return with picture, the sign-in redirect of each order form #[[file:quillfern-dev18-jdkql/quillfern-shop//test/pages.test.ts#L27-L43]] #[[file:quillfern-dev18-jdkql/quillfern-shop//test/pages.test.ts#L55-L85]].

## Do not clean this up

- The hidden `request` id and `x-request-id` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L23]] #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L33]]: do not clean this up, because a customer on a slow connection who pressed "Order and pay" twice got two parcels (ticket SHP-20, 2025-06-03).
- `if (!visitor.customer)` before the merge #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L21]]: do not clean this up, because a signed-in visitor's basket id is the customer id itself (Concluded from #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L31]]), so it would merge a basket with its own id.
- `visitor.newCookie` given to `goTo` in `addToBasket` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/product.ts#L24]]: do not clean this up, because this handler answers with a redirect, not with `show`, the other place that sets the cookie (Concluded from #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/show.ts#L9]]); without it a first-time visitor lands on an empty basket.
- Deleting the old `message` before adding the new one #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L18-L20]]: do not clean this up, because a second refusal would append a second `message` and the page reads the first (Concluded from #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/show.ts#L6]]).
- The `.catch(() => null)` on the Accounts check #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L30]]: do not clean this up, because without it every page fails whenever Accounts is away, also for somebody not signed in (Concluded: it runs on every route, #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L27]]).
- The `back` check before the redirect after sign-in #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L22]]: do not clean this up, because `back` comes from the address of the page and must stay a path inside the shop; a value starting with `//` leads to another site.
- The 21 days in `sessionCookie` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L25]]: do not clean this up, because it was raised from 14 days on purpose: "People stay signed in for three weeks, not two" (commit 7fae0e5, 2026-03-05).

## Decisions

- Sign-in lasts 21 days; 14 before (commit 7fae0e5, 2026-03-05, "People stay signed in for three weeks, not two") #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L25]].
- The `basket` cookie lasts 365 days (commit 4b5fecb, 2025-01-31, "The first pages of the shop"); reason not known #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L23]].
- A refused form goes back to its page with the reason on top; a refused GET shows an error page: the remark above `backWith` says so #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L16-L21]].
- One checkout form carries one id, so a double click makes one order (ticket SHP-20) #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L33]].
- At sign-in or registration the guest basket is merged into the account's basket, only when not signed in: ticket SHP-12 and its comment of 2025-03-04 ("We take the larger number, not both together"); the merge rule is Basket's #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L21]].
- Order calls carry the customer's id as `x-customer-id` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L37]]; another customer's order is answered as not existing (ticket SHP-29, comment of 2025-07-02; the answer is Orders').
- Pages for customers only go to sign-in and back to the same page #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L39-L40]].

## Not known

- Why a failed Accounts check is swallowed and turns a signed-in person into an unsigned visitor #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L30]]: neither code nor commits say; the team that wrote Accounts and the Shop may know.
- Why the visitor basket cookie lasts 365 days #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L23]]: nothing says; the team may know.
- Whether naming Payments `cards` in the message to a customer #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/services.ts#L17]] is intended: nothing says; the team may know.
