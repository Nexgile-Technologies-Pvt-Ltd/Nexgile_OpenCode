---
inclusion: manual
kind: system-design
scope: feature
feature: searching-for-plants-by-name
---

# Searching for plants by name design

This document designs the feature Searching for plants by name: the field Search on the first page of the shop, the match and order of results, and the empty and error states. The page, its filters and its cards are designed in Finding products design; the page of one product in Viewing product details design.

## Overview

The search is a parameter of the same list that the first page of the shop already asks for. The shop application sends the non-empty query values to the catalogue service as `GET /products?search=...`; the catalogue service cleans the word, refuses it when it has fewer than 2 characters, keeps the products whose name or Latin name contains the cleaned word and orders them: first those that begin with the word, then the others, each group in name order. The filters of Finding products and the paging act on that result. The design meets REQ-SHOP-SRCH-001 (criteria 1 to 10), REQ-SHOP-SRCH-002 (criteria 1 to 6) and the rules REQ-SHOP-SRCH-003 to REQ-SHOP-SRCH-005.

It deliberately leaves out the region names that the handbook mentions beside the common and Latin names: no code keeps such a list, and the promise is noted separately.

## Architecture

```mermaid
flowchart LR
  Browser[Browser on the shop] --> ShopPage[Shop first page: form and results]
  ShopPage -->|GET /products?search=| CatRoute[Catalogue list route]
  CatRoute --> Search[search.ts: found]
  Search --> Plain[plain-text.ts: plain]
  CatRoute --> Browse[browse.ts: filter, page, name order]
  CatRoute --> Shown[shown-product.ts: products with stock]
```

Browser is the shopper's browser; ShopPage is #[[file:apps/shop-web/src/pages/browse.ts]]; CatRoute is the `GET /products` handler in #[[file:services/catalogue/src/routes.ts]]; Search is #[[file:services/catalogue/src/search.ts]]; Plain is #[[file:packages/common/src/plain-text.ts]]; Browse is #[[file:services/catalogue/src/browse.ts]]; Shown is #[[file:services/catalogue/src/shown-product.ts]].

## Components and Interfaces

- **Shop first page** #[[file:apps/shop-web/src/pages/browse.ts]]. The field **Search** has the name `search` and keeps the submitted value (line 31). The page sends to the catalogue every non-empty query parameter except `message`, so an empty field sends no `search` at all (line 18). A `wrong_input` refusal is caught and its message is shown in the banner while the page keeps an empty result (lines 20 to 24); any other refusal is rethrown to the shop route (line 21). The same query is used in the links **More** and **Back** (lines 25 to 29) and in the form (lines 31 to 34). The page prints the count line or "Nothing fits. Try fewer filters or another word." (line 35).
- **Catalogue list route** `GET /products` #[[file:services/catalogue/src/routes.ts]] lines 25 to 30. With no `search` parameter the list is all products ordered by `byName`; with the parameter it is `found(all, words)`. Then `filtered(...)` and `pageOf(...)` run on the result (lines 28 and 29).
- **`found(products, words)`** #[[file:services/catalogue/src/search.ts]] lines 9 to 16. Inputs: the shown products and the raw search text. Output: the matching products. Throws `Refused('wrong_input', 'Please type at least 2 letters.', 400)` when the cleaned word is shorter than `SHORTEST_SEARCH = 2` (lines 6 and 11). It builds the names `plain(p.name)` and `plain(p.latinName ?? '')` (line 12), puts products whose name or Latin name starts with the word first and those that only contain it afterwards (lines 13 and 14), and orders each group with `byName` (line 15; `byName` is #[[file:services/catalogue/src/browse.ts]] line 35).
- **`plain(text)`** #[[file:packages/common/src/plain-text.ts]] line 2: Unicode NFD normalisation, removal of combining marks (`\p{M}`), lower case, trim. Applied to both the search word and the stored names, so case and accents do not matter on either side.
- **Shared error and neighbour handling**: the catalogue router answers a `Refused` as `{ code, message }` with its status (#[[file:packages/common/src/router.ts]] lines 35 to 37); the shop's call to the catalogue waits at most 10 seconds and throws `no_answer`, status 503, when the catalogue does not answer (#[[file:packages/common/src/neighbour.ts]] lines 8 and 17 to 18); the shop route shows "That did not work" with that message (#[[file:apps/shop-web/src/routes.ts]] line 32).

## Data Models

No table or field is added. The search reads the fields `name` and `latinName` of `Product` (#[[file:services/catalogue/src/product.ts]] lines 11 to 13); `latinName` is `null` for tools and raised beds and is searched as an empty text. The field `text` (line 23) is never searched. The tables `products` and `stock` have no index in #[[file/db/002-indexes.sql]]; each request reads every product and every stock row (#[[file:services/catalogue/src/shown-product.ts]] lines 17 to 19) and filters them in memory. The answer is the same `Page<ShownProduct>` as for the plain list: `{ items, page, pages, all }`.

## Error Handling

- **Search word shorter than 2 characters**: after `plain` (trim, accents removed, lower case) the catalogue refuses with `wrong_input`, status 400, message "Please type at least 2 letters." (#[[file:services/catalogue/src/search.ts]] lines 10 to 11). The shop page catches this code, shows the message in the banner and renders an empty result, which also shows "Nothing fits. Try fewer filters or another word." (#[[file:apps/shop-web/src/pages/browse.ts]] lines 20 to 24 and 35).
- **Empty Search field**: the shop page drops empty query values (line 18), so the catalogue receives no `search` and shows all products in name order. A call straight to the catalogue with `search=` (an empty string) is refused with the same message, because the cleaned word has length 0.
- **Search word of only spaces**: the shop page keeps it (it is not empty) and the catalogue trims it to an empty word and refuses it with the message above.
- **Search with filters and pages**: the catalogue applies the search first, then the filters, then the paging (#[[file:services/catalogue/src/routes.ts]] lines 28 to 29); unknown filter values follow Finding products design.
- **Catalogue service away or slower than 10 seconds**: the shop route shows the page "That did not work" with the message "A part of the shop (catalogue) does not answer at the moment. Please try again in a minute." and status 503 (#[[file:apps/shop-web/src/routes.ts]] line 32).
- No sign-in is required and the search stores nothing.

## Testing Strategy

- #[[file:test/catalogue.test.ts]] lines 10 to 14: an accented Latin name in capital letters finds the product (line 11, AC-SHOP-SRCH-001.3 and AC-SHOP-SRCH-001.4); a word that begins two names puts them first ("la" gives lady-fern then lavender, line 12, AC-SHOP-SRCH-001.5); a one-letter word after trimming (" a ") throws "at least 2 letters" (line 13, AC-SHOP-SRCH-001.10).
- #[[file:test/pages.test.ts]] line 31: `/?search=zz` shows "Nothing fits" (AC-SHOP-SRCH-002.4).
- No automatic test covers the search together with filters through HTTP, the order of the two result groups with names that only contain the word, the empty field, or the 503 page; these are read from the code only and need a test or a check by hand.