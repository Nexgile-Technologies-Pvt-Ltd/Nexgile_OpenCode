---
inclusion: manual
kind: system-design
scope: feature
feature: raised-beds-and-cold-frames-by-truck
---

# Raised beds and cold frames by truck design

This is the design of the feature **Raised beds and cold frames by truck**. It is a child of [Delivery areas, times and prices](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/delivery-areas-times-and-prices) and depends on the same delivery calculation.

## Purpose

A product has a `bulky` flag in #[[file:services/catalogue/src/product.ts#L9-L23]]. The product page prints the truck notice when the flag is true #[[file:apps/shop-web/src/pages/product.ts#L10-L19]], and the basket delivery calculation adds the 19.00 € `BULKY` charge once when any line belongs to a bulky product #[[file:services/basket/src/delivery-price.ts#L5-L11]] and #[[file:services/basket/src/priced-basket.ts#L25-L27]].

## Used by

- **Catalogue and shop product page:** reads `Product.bulky` and the product text #[[file:apps/shop-web/src/pages/product.ts#L10-L19]].
- **Basket service:** reads each product's `bulky` flag while pricing a basket #[[file:services/basket/src/priced-basket.ts#L17-L27]].
- **Orders:** receives the computed delivery total when it takes the ordered basket #[[file:services/orders/src/place-order.ts#L37-L43]].

## Components and interfaces

- `Product.bulky` is a boolean described as too large for a parcel #[[file:services/catalogue/src/product.ts#L21-L22]].
- The seed helper `bed` sets category `raised-beds` and `bulky: true` for all three raised-bed entries, including the cold frame #[[file:tools/seed/tools-and-beds.ts#L6-L6]] and #[[file:tools/seed/tools-and-beds.ts#L18-L22]]. Ordinary tools are seeded with `bulky: false` #[[file:tools/seed/tools-and-beds.ts#L4-L5]].
- The product page prints `Comes on a truck. The delivery takes about 3 weeks.` only when `p.bulky` is true #[[file:apps/shop-web/src/pages/product.ts#L17-L17]] and prints the product description from `p.text` #[[file:apps/shop-web/src/pages/product.ts#L14-L14]].
- `priced` sets `hasBulky` with `products.some(p => p.bulky && lines.some(...))`, so it is a boolean per basket, not a count #[[file:services/basket/src/priced-basket.ts#L25-L25]].
- `deliveryPrice` adds `BULKY = euros(19)` once when `hasBulky` is true, after the parcel charge decision #[[file:services/basket/src/delivery-price.ts#L5-L10]].

## Data model

- No table is specific to truck delivery. The `bulky` boolean is part of the JSON document stored in the `products` table #[[file:db/001-tables.sql#L2]] and read by Catalogue #[[file:services/catalogue/src/main.ts#L10-L14]].
- The `products` table is filled by the seed when it is empty #[[file:tools/seed.ts#L42-L61]]; a search by table name shows no writer in the shop or basket services.
- The basket does not store the truck charge; it is recomputed on every priced basket #[[file:services/basket/src/priced-basket.ts#L16-L28]].

## Error handling

- There is no separate error path for bulky products. If Catalogue cannot answer, the product page or basket request fails through the common neighbour refusal #[[file:packages/common/src/neighbour.ts#L8-L21]].
- The delivery formula never adds a second truck charge, because `hasBulky` is a boolean #[[file:services/basket/src/priced-basket.ts#L25-L26]].

## Testing

- Delivery tests check that a bulky product costs 23.90 € below the parcel limit and 19.00 € when parcel delivery is free #[[file:test/delivery-price.test.ts#L13-L16]]. The test uses a local limit of 25 euros #[[file:test/delivery-price.test.ts#L5-L6]].
- Basket pricing test checks a raised bed with goods above 50 euros: delivery 1900 cents and total 16640 cents #[[file:test/basket.test.ts#L32-L33]].
- No test covers the product-page truck notice or the seed flag; those were read from #[[file:apps/shop-web/src/pages/product.ts#L17-L17]] and #[[file:tools/seed/tools-and-beds.ts#L18-L22]].
- These tests were not run for this document.

## What else changes this data

- The `products` table is written only by the seed script when the table is empty #[[file:tools/seed.ts#L47-L61]]. Catalogue reads it #[[file:services/catalogue/src/main.ts#L10-L14]], and the basket reads product data through Catalogue's HTTP endpoint #[[file:services/basket/src/routes.ts#L13-L15]].
- The code graph returned no callers for `products` beyond the table declaration and service/seed startup; a search by table name shows no other writer.
- No background job changes the bulky flag or the truck charge.

## Decisions and gaps

- The three-week truck notice is static text on the product page and applies to every `bulky` product #[[file:apps/shop-web/src/pages/product.ts#L17-L17]]; there is no scheduling or made-to-order workflow in the code.
- Only the two raised-bed descriptions contain `Made when you order it.` #[[file:tools/seed/tools-and-beds.ts#L19-L20]]; the cold frame description does not. This is flagged on the feature page.
- The handbook says stock shows how much wood is available for raised beds; the code uses the same generic product stock count for every product #[[file:services/catalogue/src/stock.ts#L11-L18]]. This remains a handbook promise without separate code.