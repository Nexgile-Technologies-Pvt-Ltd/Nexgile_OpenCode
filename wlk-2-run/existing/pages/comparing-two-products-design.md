---
inclusion: manual
kind: system-design
scope: feature
feature: comparing-two-products
---

# Comparing two products design

This document designs the feature Comparing two products: the comparison that the catalogue service answers. No page of the shop or of the desk calls it, and the handbook, the tickets and the interview say nothing about comparing products.

## Overview

The catalogue service answers `GET /products/compare?a=<id>&b=<id>` with two product names and four rows named Category, Light, Planted in and Price; each row carries the value of both products and a boolean whether the two values are equal. The comparison reads the table `products` only and stores nothing. The design meets REQ-SHOP-CMPR-001 (criteria 1 to 12) and the rules REQ-SHOP-CMPR-002 and REQ-SHOP-CMPR-003.

It deliberately leaves out a page that would show the comparison (no page calls the route), the price today and offers, and the stock in the hall.

## Architecture

```mermaid
flowchart LR
  Caller[Caller of the catalogue service] -->|GET /products/compare?a=&b=| Route[Catalogue service: routes]
  Route --> Compare[compare-products.ts: compareProducts]
  Compare --> P[(products table)]
```

Caller is whoever calls the catalogue service over HTTP. No page of the shop application (#[[file:apps/shop-web/src/routes.ts]]) or of the desk (#[[file:apps/desk/src/routes.ts]]) asks for the comparison, and the code has no other call of `/products/compare`. Route is #[[file:services/catalogue/src/routes.ts]]; Compare is #[[file:services/catalogue/src/compare-products.ts]]; P is the table `products` of #[[file:db/001-tables.sql]] line 2.

## Components and Interfaces

- **Route** #[[file:services/catalogue/src/routes.ts]] line 31: `GET /products/compare` reads the query parameters `a` and `b`, each replaced by an empty string when missing, and calls `compareProducts(products, one, other)`. The answer is JSON; refusals become `{ code, message }` with their status (#[[file:packages/common/src/router.ts]] lines 35 to 37).
- **`compareProducts(products, one, other)`** #[[file:services/catalogue/src/compare-products.ts]] lines 11 to 19. Inputs: the `products` table and the two ids as text. Output: `Comparison` (`{ names: [string, string]; rows: Array<{ what: string; values: [string, string]; same: boolean }> }`, lines 5 to 8). Errors: `Refused('wrong_input', 'Please choose two different products.', 400)` when the two ids are equal (line 12); `Refused('not_found', 'We do not know this product.', 404)` when an id names no product (line 13 through `need` of #[[file:packages/common/src/refused.ts]] line 8).
- **Who calls it**: the code graph's caller query on `compareProducts` names only `catalogueRoutes` (#[[file:services/catalogue/src/routes.ts]] line 23) and the import in the same file. Neither #[[file:apps/shop-web/src/routes.ts]] nor #[[file:apps/desk/src/routes.ts]] registers a page that asks for it.
- **The answer**: `names` holds `[a.name, b.name]` (line 16). `rows` holds, in this order (line 17): Category `p.category`; Light `p.light ?? 'any'`; Planted in `p.plantingMonths.join(', ')`; Price `String(p.price)`. `same` compares the two text values with `===` (line 14). The `Product` fields used are `name`, `category`, `light`, `plantingMonths` and `price` (#[[file:services/catalogue/src/product.ts]] lines 11 to 18); `latinName`, `offer`, `bulky` and `text` are not read.

## Data Models

No table or field is added. The comparison reads `Product` records from `products` (#[[file:db/001-tables.sql]] line 2): `category` is one of `CATEGORIES` (#[[file:services/catalogue/src/product.ts]] line 3), `light` is one of `LIGHTS` or `null` (lines 6 and 15), `plantingMonths` is a list of numbers 1 to 12 (lines 16 to 17), and `price` is whole cents (line 18). An answer for two seed products, Yarrow and Lavender, has this shape:

```json
{
  "names": ["Yarrow", "Lavender"],
  "rows": [
    { "what": "Category", "values": ["plants", "plants"], "same": true },
    { "what": "Light", "values": ["sun", "sun"], "same": true },
    { "what": "Planted in", "values": ["3, 4, 5, 9, 10", "4, 5, 9"], "same": false },
    { "what": "Price", "values": ["450", "540"], "same": false }
  ]
}
```

The Price row uses `String(p.price)`, the usual price in whole cents as digits; an offer is not used. The Planted in row uses the stored order of the months, not the month words of #[[file:services/catalogue/src/planting-time.ts]].

### What else changes this data

The code graph was asked for the callers of `products`; it names only the table definition (#[[file:db/001-tables.sql]] line 2), the constant in #[[file:services/catalogue/src/main.ts]] line 10 and #[[file:tools/seed.ts]] line 47, not the readers or writers. Read from the code: `products` is written only by the seed script #[[file:tools/seed.ts]] line 61, and only when the table is empty (line 48). Nothing changes a product while the shop runs.

## Error Handling

- **Same id twice, or both ids missing**: the route passes `''` for a missing `a` or `b` (#[[file:services/catalogue/src/routes.ts]] line 31), so two missing ids are equal to each other and `one === other` throws `wrong_input`, status 400, message "Please choose two different products." (#[[file:services/catalogue/src/compare-products.ts]] line 12; #[[file:packages/common/src/refused.ts]] line 10).
- **Unknown id**: `products.get` gives null and `need` throws `not_found`, status 404, message "We do not know this product." (compare-products.ts line 13; refused.ts line 8). This is also the answer when one id is missing and the other names a product.
- **Failure inside the catalogue**: status 500 with `{ code: 'broken', message: 'Something went wrong on our side. Please try again.' }` (#[[file:packages/common/src/router.ts]] lines 35 to 37).
- No right is checked and nothing is stored: the route is registered like the other catalogue routes without a session or header check.

## Testing Strategy

No test in #[[file:test/catalogue.test.ts]], #[[file:test/pages.test.ts]] or any other test file calls `compareProducts` or `/products/compare`; all criteria of this feature are read from the code only. Tests are needed for the four rows and their order, the `same` mark on equal and different values, the "any" light when a product has none, the empty Planted in text for tools, the 400 and 404 refusals, and the usual price in cents. A check by hand can call `GET /products/compare?a=<id>&b=<id>` on the running catalogue service.