---
inclusion: manual
kind: system-design
scope: feature
feature: finding-products
---

# Finding products design

This document designs the feature Finding products. It covers the first page of the shop and the product list that the catalogue service answers for it. Searching by a word, the page of one product and the comparison of two products have their own designs.

## Overview

The first page of the shop lists everything the shop sells, twelve on a page, in the order of the names, and narrows the list with four filters. The shop application renders the form, the count line, the cards and the links More and Back; the catalogue service reads the products table and the stock table, computes the price today, the stock words and the planting words of each product, filters the list and cuts it into pages. The design meets REQ-SHOP-001 (criteria 1 to 10), REQ-SHOP-002 (criteria 1 to 11), REQ-SHOP-003 (criteria 1 to 8) and the rules REQ-SHOP-004 to REQ-SHOP-007.

It deliberately leaves out the search match (Searching for plants by name), the page of one product (Viewing product details), and any change to the products or to the stock in the hall (Stock in the hall).

## Architecture

```mermaid
flowchart LR
  Browser[Browser on the shop] --> ShopPage[Shop application: first page]
  ShopPage -->|GET /products| CatRoutes[Catalogue service: routes]
  CatRoutes --> Browse[browse.ts: filter, name order, pages]
  CatRoutes --> Shown[shown-product.ts: price today, stock words, planting words]
  Shown --> P[(products table)]
  Shown --> S[(stock table)]
  Desk[Desk application: stock page] -->|GET /products?page=| CatRoutes
```

The box Browser is the shopper's browser; ShopPage is the page #[[file:apps/shop-web/src/pages/browse.ts]] reached through #[[file:apps/shop-web/src/routes.ts]]; CatRoutes is the catalogue route #[[file:services/catalogue/src/routes.ts]]; Browse is #[[file:services/catalogue/src/browse.ts]]; Shown is #[[file:services/catalogue/src/shown-product.ts]]; P is the table `products` and S the table `stock` of #[[file:db/001-tables.sql]]; Desk is the stock page of the desk, #[[file:apps/desk/src/pages/stock.ts]], which asks the same list page by page (its rules belong to Stock in the hall).

## Components and Interfaces

- **First page of the shop** #[[file:apps/shop-web/src/pages/browse.ts]] (lines 17 to 38). It keeps every non-empty query parameter except `message` (line 18), asks the catalogue service with `GET /products?<query>` (line 20), and catches a `wrong_input` refusal, putting its message in the banner and returning an empty page (lines 20 to 24). It prints the form (lines 31 to 34), the count line or the empty text (line 35), the cards (line 36) and the links Back and More built with the same query and another `page` (lines 25 to 29 and 37). Values are escaped by #[[file:packages/pages/src/html.ts]] and the shell, menu and message banner come from #[[file:packages/pages/src/layout.ts]] and #[[file:apps/shop-web/src/show.ts]]. The route `GET /` is registered at #[[file:apps/shop-web/src/routes.ts]] line 36 without a sign-in check.
- **Catalogue list route** `GET /products` #[[file:services/catalogue/src/routes.ts]] (lines 25 to 30). Query parameters: `search`, `category`, `light`, `month`, `stock=yes`, `page`. It builds every shown product, sorts by name when `search` is absent, applies the search when present, filters, then pages. It answers JSON `{ items, page, pages, all }` (the type `Page<ShownProduct>` of #[[file:services/catalogue/src/browse.ts]] lines 13 to 18).
- **Filter, order and pages** #[[file:services/catalogue/src/browse.ts]]. `filtered(products, filter)` keeps a product when it matches every chosen filter (lines 20 to 26). `pageOf(items, wanted)` gives `ON_A_PAGE = 12` (line 3) items and clamps the page (lines 29 to 33). `byName` orders products by their `name` (line 35).
- **Shown product** #[[file:services/catalogue/src/shown-product.ts]] (lines 17 to 23). `shownProducts` reads every product and every stock row once and adds `today`, `inStock`, `stockWords` and `plantingWords`; `shownProduct` does the same for one product.
- **Price, stock words, planting words** #[[file:services/catalogue/src/price.ts]] (lines 6 to 8), #[[file:services/catalogue/src/stock.ts]] (lines 11 to 18), #[[file:services/catalogue/src/planting-time.ts]] (lines 9 to 16), formatting of amounts #[[file:packages/common/src/money.ts]] (lines 4 to 7).
- **Product model** #[[file:services/catalogue/src/product.ts]]: the categories `CATEGORIES` (line 3), the lights `LIGHTS` (line 6) and the fields of `Product` (lines 9 to 23).
- **Asking another part** #[[file:packages/common/src/neighbour.ts]]: `ask` waits at most 10 seconds (lines 8 and 17) and turns a missing answer into `Refused('no_answer', ..., 503)` (line 18).

## Data Models

The tables are documents with an id in PostgreSQL (#[[file:db/001-tables.sql]] lines 2 and 3). No table or field changes:

| Record | Fields |
| --- | --- |
| `Product` (table `products`) | `id: string`; `name: string`; `latinName: string \| null` (plants, seeds and bulbs only); `category: 'plants' \| 'seeds' \| 'bulbs' \| 'tools' \| 'raised-beds'`; `light: 'sun' \| 'half-shade' \| 'shade' \| null`; `plantingMonths: number[]` (1 to 12); `price: Cents` (whole cents); `offer: { price: Cents; until: 'YYYY-MM-DD' } \| null`; `bulky: boolean`; `text: string` |
| `Stock` (table `stock`) | `id: string`; `pieces: number` (pieces in the hall, 0 or more); `takenBy: Record<orderId, quantity>` (pieces orders took) |
| `ShownProduct` (computed) | every field of `Product`, plus `today: Cents` (the offer price while its last day is today in UTC or later, otherwise the price), `inStock: number` (pieces, 0 when there is no stock row), `stockWords: string`, `plantingWords: string` |
| `Page<T>` (answer) | `items: T[]`; `page: number`; `pages: number`; `all: number` |

### What else changes this data

The code graph was asked for the callers of the tables `products` and `stock`; it names only the table definitions (#[[file:db/001-tables.sql]] lines 2 and 3), the constants in #[[file:services/catalogue/src/main.ts]] lines 10 and 11 and the seed script #[[file:tools/seed.ts]] line 47, not the readers or writers, because the code reaches both tables by their name through `table('products')` and `table('stock')`. Read from the code:

- `products` is written only by the seed script #[[file:tools/seed.ts]] line 61, and only when the table is empty (line 48). No service writes a product while the shop runs.
- `stock` is written by `PUT /stock/:id` in #[[file:services/catalogue/src/routes.ts]] lines 33 to 38, which the stock page of the desk calls (#[[file:apps/desk/src/pages/stock.ts]] line 17), and by the listeners in #[[file:services/catalogue/src/stock-question.ts]] lines 25 to 52 (topics `order.to-check`, `stock.to-release` and `return.arrived`). Their rules stand in Stock in the hall and in the order features.

Both writers change what the cards show: a new piece count moves the stock words between "Sold out", "Only a few left" and "In stock", and a changed product price or offer moves the price on the card.

## Error Handling

- **Page numbers outside the list**: a page below 1, zero, not a number, or above the last page is moved to the first or last page (#[[file:services/catalogue/src/browse.ts]] lines 30 to 32). An empty list answers `page: 1, pages: 1, items: []`.
- **Filter values**: a `category` or `light` that is not one of the choices is ignored (#[[file:services/catalogue/src/routes.ts]] line 12 and lines 16 to 17). A `month` that is 0 or not a number is ignored (line 18); any other month number filters the list and, when no product has it, shows no product (#[[file:services/catalogue/src/browse.ts]] line 24).
- **Nothing fits**: the shop page prints "Nothing fits. Try fewer filters or another word." whenever `all` is 0 (#[[file:apps/shop-web/src/pages/browse.ts]] line 35).
- **Too-short search**: the catalogue refuses with `wrong_input`, status 400 and the message that the search gives (Searching for plants by name); the first page catches only `wrong_input`, shows the message in the banner and keeps the page with an empty result (#[[file:apps/shop-web/src/pages/browse.ts]] lines 20 to 24).
- **Catalogue service away or slower than 10 seconds**: the call is aborted and turned into `Refused('no_answer', 'A part of the shop (catalogue) does not answer at the moment. Please try again in a minute.', 503)` (#[[file:packages/common/src/neighbour.ts]] lines 8 and 17 to 18); the shop route shows the page "That did not work" with that message, a link "To the first page" and status 503 (#[[file:apps/shop-web/src/routes.ts]] line 32).
- **Failure inside the catalogue**: the router answers status 500 with `{ code: 'broken', message: 'Something went wrong on our side. Please try again.' }` (#[[file:packages/common/src/router.ts]] lines 35 to 37). Nothing is stored on any path of this feature.

## Testing Strategy

- #[[file:test/catalogue.test.ts]] lines 16 to 20 prove filters work together (AC-SHOP-002.5) and lines 22 to 27 prove twelve on a page, an out-of-range page showing the last one and the empty list (AC-SHOP-001.2, AC-SHOP-001.6, AC-SHOP-001.7). Line 36 proves the three stock words at 0, 4 and 5 pieces (AC-SHOP-003.6, AC-SHOP-003.7, AC-SHOP-003.8).
- #[[file:test/pages.test.ts]] line 30 proves the count line on the first page ("4 found, page 1 of 1", AC-SHOP-001.3) and line 31 proves the empty text "Nothing fits" (AC-SHOP-001.8, through a search).
- No automatic test covers the price format on a card, the unknown filter values, page numbers through HTTP, or the status 503 page; these were read from the code only and have to be checked by hand or given a test.