---
inclusion: manual
kind: system-design
scope: feature
feature: delivery-areas-times-and-prices
---

# Delivery areas, times and prices design

This is the design of the feature **Delivery areas, times and prices**. It is part of [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers); [Raised beds and cold frames by truck](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/raised-beds-and-cold-frames-by-truck) describes the bulky truck charge that runs through the same delivery calculation.

## Purpose

Parcel delivery pricing is calculated in #[[file:services/basket/src/delivery-price.ts#L1-L11]] and called while pricing a basket in #[[file:services/basket/src/priced-basket.ts#L23-L27]]. The delivery-area check lives in Orders and runs during order placement in #[[file:services/orders/src/address.ts#L18-L23]] and #[[file:services/orders/src/place-order.ts#L36-L36]].

## Used by

- **Basket service:** `priced` calls `deliveryPrice(goods - worth, hasBulky)` #[[file:services/basket/src/priced-basket.ts#L25-L26]].
- **Shop basket page:** prints the delivery amount or `free` #[[file:apps/shop-web/src/pages/basket.ts#L8-L11]].
- **Orders:** calls `checkWhereTo` before placing an order #[[file:services/orders/src/place-order.ts#L36-L36]] and stores the delivery amount on the order #[[file:services/orders/src/place-order.ts#L37-L43]].

## Components and interfaces

- `FREE_FROM` is 50 euros, `PARCEL` is 4.90 euros, and `BULKY` is 19 euros #[[file:services/basket/src/delivery-price.ts#L3-L6]]. `deliveryPrice` returns `(goods >= freeFrom ? 0 : PARCEL) + (hasBulky ? BULKY : 0)` #[[file:services/basket/src/delivery-price.ts#L9-L11]]. The bulky surcharge is designed on [Raised beds and cold frames by truck](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/raised-beds-and-cold-frames-by-truck).
- The free-delivery threshold is tested against `goods - worth`, where `worth` is 0 when the voucher does not count #[[file:services/basket/src/priced-basket.ts#L23-L26]].
- An empty basket sets delivery to 0 #[[file:services/basket/src/priced-basket.ts#L26-L26]].
- `checkWhereTo` refuses an order when `address.postcode.startsWith('99')` and any order line has category `plants`, with code `no_plants_to_islands` and status 409 #[[file:services/orders/src/address.ts#L18-L23]].
- The postcode format is validated as five digits before the island check #[[file:services/orders/src/address.ts#L13-L15]].

## Data models

- No table stores a delivery price: it is computed each time a basket is priced from current goods, voucher and bulky flags #[[file:services/basket/src/priced-basket.ts#L17-L28]].
- The order stores the calculated `delivery` amount #[[file:services/orders/src/place-order.ts#L37-L43]] and the checked `address` #[[file:services/orders/src/place-order.ts#L30-L43]].
- `products` supplies the `bulky` and `category` fields through the Catalogue service #[[file:services/catalogue/src/product.ts#L3-L23]].

## Depends on

- **Catalogue:** the basket asks it for each product's today price, `bulky` flag and `inStock` count #[[file:services/basket/src/routes.ts#L13-L15]]. If Catalogue does not answer within 10 seconds, the basket request is refused with status 503 #[[file:packages/common/src/neighbour.ts#L8-L18]].
- **Basket:** Orders asks it for the checked basket and uses the returned delivery amount #[[file:services/orders/src/place-order.ts#L33-L43]].

## What else changes this data

- The `products` table is read by Catalogue and seeded in #[[file:tools/seed.ts#L47-L52]]; a search by table name shows no writer in this feature.
- `baskets` is written only by the Basket service routes; Orders reads and takes the basket through HTTP #[[file:services/orders/src/place-order.ts#L37-L38]]. The code graph returned no callers for `baskets`.
- No background job changes delivery prices or postcode checks.

## Testing

- Delivery price tests check one cent below and at a limit, and the truck charge with and without free parcel delivery #[[file:test/delivery-price.test.ts#L8-L16]]. The test passes its own limit of 25 euros, while production uses 50 euros #[[file:services/basket/src/delivery-price.ts#L3-L3]].
- Basket pricing test checks 4.90 euros below 50 and free parcel delivery above 50 #[[file:test/basket.test.ts#L28-L34]].
- Island tests check refusal with plants, acceptance after removing plants, and postcode digits #[[file:test/address.test.ts#L7-L13]] and #[[file:test/address.test.ts#L25-L29]].
- These tests were not run for this document.

## Decisions and gaps

- The free-delivery threshold is 50 euros in the code and in SHP-16, while the at-a-glance handbook page still says 40 euros; flagged on the feature page.
- No code shows a delivery time or checks a country; the handbook promises 2 to 4 working days and no delivery outside the country. Both are flagged on the feature page.
- The island rule compares the first two digits `99` of a five-digit postcode #[[file:services/orders/src/address.ts#L14-L22]]; SHP-27 gives the reason of the plant-office health certificate.