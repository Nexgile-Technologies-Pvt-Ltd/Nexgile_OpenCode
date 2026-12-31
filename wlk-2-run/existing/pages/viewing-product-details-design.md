---
inclusion: manual
kind: system-design
scope: feature
feature: viewing-product-details
---

# Viewing product details design

This document designs the feature Viewing product details: the page of one product in the shop and the product route of the catalogue service that fills it. The list page is designed in Finding products design, the search in Searching for plants by name design, and the form's action belongs to Shopping basket and vouchers.

## Overview

A shopper opens `/products/<id>` in the shop application. The page asks the catalogue service for that product; the catalogue service reads the product and its stock, adds the price today, the stock words and the planting words, and answers. The shop page prints the name as its title, the Latin name, the description, light and planting sentences, the price with an offer, the stock words, the truck sentence for a bulky product, and the form to add pieces to the basket when the piece count is not 0. The design meets REQ-SHOP-PROD-001 (criteria 1 to 12), REQ-SHOP-PROD-002 (criteria 1 to 6), REQ-SHOP-PROD-003 (criteria 1 to 8), REQ-SHOP-PROD-004 (criteria 1 and 2) and the rules REQ-SHOP-PROD-005 to REQ-SHOP-PROD-007.

It leaves out what happens after pressing **Add to basket** (Shopping basket and vouchers), entering stock at the desk (Stock in the hall), the list and its search, and the comparison of two products.

## Architecture

```mermaid
flowchart LR
  Browser[Browser on the shop] --> Page[Shop application: product page]
  Page -->|GET /products/:id| CatRoute[Catalogue service: product route]
  CatRoute --> Shown[shown-product.ts: shownProduct]
  Shown --> Price[price.ts: priceToday]
  Shown --> Planting[planting-time.ts: plantingWords]
  Shown --> Words[stock.ts: stockWords and piecesOf]
  Shown --> P[(products table)]
  Words --> S[(stock table)]
  OrderWriters[Orders and returns: stock-question.ts] --> S
  Desk[Desk application: stock page] -->|PUT /stock/:id| CatRoute
```

Browser is the shopper's browser; Page is #[[file:apps/shop-web/src/pages/product.ts]], reached through #[[file:apps/shop-web/src/routes.ts]] line 37; CatRoute is the `GET /products/:id` handler in #[[file:services/catalogue/src/routes.ts]] line 32; Shown is #[[file:services/catalogue/src/shown-product.ts]]; Price is #[[file:services/catalogue/src/price.ts]]; Planting is #[[file:services/catalogue/src/planting-time.ts]]; Words is #[[file:services/catalogue/src/stock.ts]]; P and S are the tables `products` and `stock` of #[[file:db/001-tables.sql]]; OrderWriters is #[[file:services/catalogue/src/stock-question.ts]]; Desk is the stock page #[[file:apps/desk/src/pages/stock.ts]].

## Components and Interfaces

- **Shop product page** #[[file:apps/shop-web/src/pages/product.ts]] lines 10 to 19. It asks the catalogue with `GET /products/<encoded id>` (line 11) and prints the page with the product's name as its title (line 12). Lines 13 to 18 hold the sentences and the form: Latin name in italics when present (line 13); description (line 14); light sentence from `LIGHT` (line 8) and planting sentence when non-empty (line 15); price today, and when it is lower than the usual price " instead of " the usual price and ", until " the offer's last day (line 16); the truck sentence when `bulky` (line 17); the form with **Pieces** (`quantity`, number, minimum 1, value 1) and **Add to basket**, only when `inStock` is not 0 (line 18). Values are escaped by #[[file:packages/pages/src/html.ts]]. The form posts to `/products/:id`, handled at lines 21 to 24, which forwards to the basket service and leads to the basket page; that rule stands in Shopping basket and vouchers.
- **Catalogue product route** `GET /products/:id` #[[file:services/catalogue/src/routes.ts]] line 32. It looks up the product with `need(await products.get(id), 'product')`, reads the pieces with `piecesOf(stock, id)` and calls `shownProduct(product, pieces, clock)`. An unknown id throws `Refused('not_found', 'We do not know this product.', 404)` (#[[file:packages/common/src/refused.ts]] line 8).
- **`shownProduct(p, inStock, clock)`** #[[file:services/catalogue/src/shown-product.ts]] lines 22 to 23: spreads the product and adds `today: priceToday(p, clock)`, `inStock`, `stockWords: stockWords(inStock)` and `plantingWords: plantingWords(p)`.
- **`priceToday`** #[[file:services/catalogue/src/price.ts]] lines 6 to 8: `today` is the first 10 characters of `clock.now().toISOString()`, the date in UTC; the offer price counts while `offer.until >= today` (a text comparison of `YYYY-MM-DD`), the last day included.
- **`stockWords` and `piecesOf`** #[[file:services/catalogue/src/stock.ts]]: `FEW = 5` (line 16), `stockWords` gives "Sold out" at 0, "Only a few left" below 5 and "In stock" from 5 (line 18); `piecesOf` gives the stored `pieces`, or 0 when the product has no stock row (lines 11 to 12).
- **`plantingWords`** #[[file:services/catalogue/src/planting-time.ts]] lines 9 to 16: 12 months give "All year" (line 11); otherwise each month whose month before is not in the list starts a run, the run follows the month after while it is in the list (lines 5 to 6 and 12 to 15), a run of one month is its name and a longer run is "first to last", runs are joined by ", " (line 16). No month gives the empty text.
- **Formatting** #[[file:packages/common/src/money.ts]] lines 6 to 7: cents become euros with two decimals and the sign `€`, for example 450 becomes "4.50 €".
- **Errors and the neighbour**: #[[file:packages/common/src/router.ts]] lines 35 to 37; #[[file:packages/common/src/neighbour.ts]] lines 8 and 17 to 18; #[[file:apps/shop-web/src/routes.ts]] line 32.

## Data Models

No table or field is added. The page reads one `Product` row and one `Stock` row (#[[file:db/001-tables.sql]] lines 2 and 3) and answers a `ShownProduct`: every field of `Product` (#[[file:services/catalogue/src/product.ts]] lines 9 to 23) plus `today: Cents`, `inStock: number`, `stockWords: string` and `plantingWords: string` (#[[file:services/catalogue/src/shown-product.ts]] lines 10 to 15). The offer is `{ price: Cents; until: string } | null` (product.ts lines 20), where `until` is a day written as `YYYY-MM-DD`. Neither `products` nor `stock` has an index in #[[file/db/002-indexes.sql]]; the lookup is by primary key `id`.

### What else changes this data

The code graph was asked for the callers of `products` and `stock`; it names only the table definitions (#[[file:db/001-tables.sql]] lines 2 and 3), the constants of #[[file:services/catalogue/src/main.ts]] lines 10 to 11 and #[[file:tools/seed.ts]] line 47, not the readers or writers, because the code reaches the tables by name. Read from the code:

- `products` is written only by the seed script #[[file:tools/seed.ts]] line 61, and only when the table is empty (line 48).
- `stock` is written by `PUT /stock/:id` (#[[file:services/catalogue/src/routes.ts]] lines 33 to 38, called by the desk stock page #[[file:apps/desk/src/pages/stock.ts]] line 17) and by the listeners in #[[file:services/catalogue/src/stock-question.ts]] lines 25 to 52 (`order.to-check`, `stock.to-release`, `return.arrived`). Their rules stand in Stock in the hall and in the order features.

These writers decide what this page shows: `stock.pieces` sets `inStock`, the stock words and whether the form is shown; a product's `price` and `offer` set the price line.

## Error Handling

- **Unknown product id**: `products.get` gives null, `need` throws `Refused('not_found', 'We do not know this product.', 404)` (#[[file:services/catalogue/src/routes.ts]] line 32, #[[file:packages/common/src/refused.ts]] line 8). The catalogue answers `{ code: 'not_found', message: 'We do not know this product.' }` with status 404 (#[[file:packages/common/src/router.ts]] line 35); the shop route shows the page titled "Not found" with that message, a link "To the first page" and status 404 (#[[file:apps/shop-web/src/routes.ts]] line 32).
- **Product without a stock row**: `piecesOf` gives 0, so the page shows "Sold out" and no form (#[[file:services/catalogue/src/stock.ts]] lines 11 to 12; #[[file:apps/shop-web/src/pages/product.ts]] lines 16 and 18). The same happens with a stored 0.
- **Catalogue service away or slower than 10 seconds**: `Refused('no_answer', ..., 503)` (#[[file:packages/common/src/neighbour.ts]] lines 8 and 17 to 18); the shop route shows "That did not work" with the message "A part of the shop (catalogue) does not answer at the moment. Please try again in a minute." and status 503 (#[[file:apps/shop-web/src/routes.ts]] line 32).
- **Missing optional fields**: no Latin name, no light, no planting months or not bulky simply leave their sentence out (lines 13, 15 and 17 of #[[file:apps/shop-web/src/pages/product.ts]]).
- **Offer edges**: on its last day in UTC the offer price still counts; from the next day in UTC the usual price shows (#[[file:services/catalogue/src/price.ts]] lines 7 to 8). An offer whose price equals the usual price shows one price only, because the " instead of " part needs `today < price` (#[[file:apps/shop-web/src/pages/product.ts]] line 16).
- **Failure inside the catalogue**: status 500 "Something went wrong on our side. Please try again." (#[[file:packages/common/src/router.ts]] lines 35 to 37). No path stores anything and no sign-in is checked.

## Testing Strategy

- #[[file:test/catalogue.test.ts]] lines 29 to 33 prove an offer counts through its last day (23:00 UTC on 2027-03-31 gives the offer price, 00:00 UTC on 2027-04-01 the usual price): REQ-SHOP-PROD-002 criteria 2 and 3 and REQ-SHOP-PROD-006.
- #[[file:test/catalogue.test.ts]] lines 35 to 42 prove the stock words at 0, 4 and 5 pieces (line 36) and the planting words (lines 37 to 41, covering REQ-SHOP-PROD-001 criteria 8 to 12).
- #[[file:test/pages.test.ts]] line 32 posts to `/products/rake` and expects "It is in your basket."; this exercises the form of the page and the basket behind it (Shopping basket and vouchers).
- No automatic test covers the 404 page, the 503 page, the Latin name and description lines, or the form hidden at 0 pieces; these are read from the code only and need a test or a check by hand.