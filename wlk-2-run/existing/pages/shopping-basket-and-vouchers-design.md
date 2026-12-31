---
inclusion: manual
kind: system-design
scope: feature
feature: shopping-basket-and-vouchers
---

# Shopping basket and vouchers design

This is the design of the feature **Shopping basket and vouchers**. Vouchers are designed on the page of [Voucher codes](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/voucher-codes), delivery pricing on [Delivery areas, times and prices](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/delivery-areas-times-and-prices), and bulky truck products on [Raised beds and cold frames by truck](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/raised-beds-and-cold-frames-by-truck).

## Purpose

The Basket service, in #[[folder:services/basket/src]], stores one basket per id and prices it from current catalogue data #[[file:services/basket/src/main.ts#L1-L11]]. The shop application, in #[[folder:apps/shop-web/src/pages]], shows the basket page, changes quantities, applies voucher codes, and merges the visitor basket after sign-in #[[file:apps/shop-web/src/pages/basket.ts#L13-L34]]. Orders reads the basket through HTTP when an order is placed #[[file:services/orders/src/place-order.ts#L32-L38]].

## Used by

- **Shop application:** basket page and its quantity and voucher forms #[[file:apps/shop-web/src/pages/basket.ts#L13-L34]], add-to-basket on a product page #[[file:apps/shop-web/src/pages/product.ts#L21-L24]], and sign-in/registration merge #[[file:apps/shop-web/src/pages/account.ts#L17-L25]].
- **Orders:** order placement reads the priced basket and calls `POST /baskets/:id/ordered` #[[file:services/orders/src/place-order.ts#L32-L38]].
- **Checkout page:** displays the same priced basket sums #[[file:apps/shop-web/src/pages/checkout.ts#L17-L25]].

## Components and interfaces

- Basket routes live in #[[file:services/basket/src/routes.ts#L12-L59]]: `GET /baskets/:id`, `POST /baskets/:id/lines`, `PUT /baskets/:id/lines/:productId`, `POST /baskets/:id/voucher`, `DELETE /baskets/:id/voucher`, `POST /baskets/:id/merge`, and `POST /baskets/:id/ordered`.
- Line changes are pure functions in #[[file:services/basket/src/change-basket.ts#L5-L24]]. `checked` rejects non-integers, negatives, and quantities above `MOST_OF_ONE` #[[file:services/basket/src/limits.ts#L1-L2]]. `withQuantity` replaces or creates one line and removes it at zero #[[file:services/basket/src/change-basket.ts#L11-L18]]. `added` combines new pieces with the existing line #[[file:services/basket/src/change-basket.ts#L20-L24]].
- Sign-in merge is `mergedBaskets` #[[file:services/basket/src/merge-baskets.ts#L3-L11]]: the account basket keeps its lines, duplicate products take the larger quantity, new visitor products are appended, and the voucher is the account basket's voucher when set, otherwise the visitor's.
- The shop visitor identity is chosen in #[[file:apps/shop-web/src/visitor.ts#L21-L35]]: signed-in customers use their customer id; visitors receive `visitor-<token>` stored in the `basket` cookie for 365 days #[[file:apps/shop-web/src/visitor.ts#L23-L34]].

## Data models

- Table `baskets` is declared in #[[file:db/001-tables.sql#L4]] with id text primary key and data jsonb.
- `Basket` is `{ id, lines: [{ productId, quantity }], voucher: string | null }` #[[file:services/basket/src/basket.ts#L4-L14]]. A missing row is read as an empty basket #[[file:services/basket/src/basket.ts#L27-L29]].
- `PricedBasket` adds product name, category, price, line total and in-stock count, plus `goods`, `voucher`, `delivery`, and `total` #[[file:services/basket/src/priced-basket.ts#L7-L14]]. Pricing is recalculated on every read #[[file:services/basket/src/priced-basket.ts#L16-L28]].
- No other service writes the `baskets` table: the code graph returned no callers for `baskets`, and a search by table name shows writes only in the Basket service routes. Orders uses the HTTP endpoint #[[file:services/orders/src/place-order.ts#L37-L38]].

## Error handling

- Invalid quantities return the messages in #[[file:services/basket/src/change-basket.ts#L5-L8]].
- Catalogue calls go through #[[file:packages/common/src/neighbour.ts#L8-L21]] with a 10-second timeout; a failed call becomes a 503 refusal with the service name in the message #[[file:packages/common/src/neighbour.ts#L18-L20]]. The basket route uses this call for each line #[[file:services/basket/src/routes.ts#L13-L15]].
- The shop's POST routes catch `Refused` and redirect back to the referring page with the refusal message #[[file:apps/shop-web/src/routes.ts#L16-L32]].
- `POST /baskets/:id/ordered` removes the basket before pricing; a second concurrent request sees an empty basket. If pricing or voucher marking throws, the removed basket is stored again #[[file:services/basket/src/routes.ts#L47-L58]].

## Testing

- Unit tests cover line merging, zero removal, the 20-piece limit and invalid quantities #[[file:test/basket.test.ts#L9-L20]].
- Merge tests cover the larger quantity, new visitor products and the visitor voucher #[[file:test/basket.test.ts#L22-L26]].
- Pricing tests cover recalculation with today's prices and delivery #[[file:test/basket.test.ts#L28-L34]].
- Browser-level tests cover adding to the basket, sign-in merge and checkout #[[file:test/pages.test.ts#L29-L55]]. These tests were not run for this document.

## What else changes this data

The `baskets` table is written only by the Basket service. Another part changes a basket only through its HTTP routes: the shop adds lines, changes quantities, applies or removes vouchers, and merges baskets #[[file:services/basket/src/routes.ts#L23-L46]]; Orders calls `POST /baskets/:id/ordered` #[[file:services/orders/src/place-order.ts#L37-L38]]. No background job in the repository writes `baskets`.

## Decisions and known gaps

- The code sets a 365-day basket cookie and has no code that empties a basket after 30 days; the handbook promises 30 days. This is flagged on the feature page.
- No source states why the limit is 20 pieces; the feature page asks about it.
- The comment on `POST /baskets/:id/ordered` explains the removal race #[[file:services/basket/src/routes.ts#L47-L50]], and the implementation follows it.