---
inclusion: manual
kind: system-design
scope: feature
feature: stock-in-the-hall
---

# Stock in the hall design

## Overview

This design covers the feature page Stock in the hall: the desk's Stock page, the catalogue's stock record, the words the shop shows for availability, the pieces an order sets aside and the goods put back on the shelf when a returned parcel arrives. It meets REQ-STOCK-001 to REQ-STOCK-004 (criteria AC-STOCK-001.1 to AC-STOCK-004.5) and the rules REQ-STOCK-005 and REQ-STOCK-006. It does not design the press that marks a parcel as arrived (Receiving a returned parcel at the desk), what the orders service decides from the answer of the hall (Orders being checked and confirmed), or the pages that show availability (Viewing product details, Finding products, Shopping basket and vouchers).

## Architecture

```mermaid
flowchart LR
  Desk["Desk (apps/desk)"] -->|"GET /products?page=N, PUT /stock/:id"| Catalogue["Catalogue (services/catalogue)"]
  Orders["Orders (services/orders)"] -->|"order.to-check, stock.to-release"| Catalogue
  Orders -->|"return.arrived"| Catalogue
  Catalogue -->|"stock.answered"| Orders
```

The boxes are the desk application (the Stock page), the catalogue service (the stock record, its routes and its queue listeners) and the orders service (which asks whether the pieces are there and tells when pieces are released or a parcel arrived). The desk reaches the catalogue over HTTP through `neighbour`; the catalogue and the orders service reach each other only through the queue, with the topics listed in the Data Models section.

## Components and Interfaces

### Desk: Stock page

- The page is in #[[file:apps/desk/src/pages/stock.ts]] and is registered in #[[file:apps/desk/src/routes.ts]] as `GET /stock` and `POST /stock/:id`. Both pass through the desk's `on` wrapper, which asks `colleagueOf` in #[[file:apps/desk/src/colleague.ts]] for the signed-in colleague; without a valid cookie the desk answers 401 with the sign-in form. Meets AC-STOCK-001.7.
- `stockPage` asks the catalogue `GET /products?page=N` and shows the line "Page N of M", a table with the columns "What" and "Pieces in the hall", one row per product, and the link "More" while the page is before the last. Each row has a form to `/stock/:id` with a hidden `page`, a field `pieces` (`type="number" min="0"`) filled with `inStock` and the button "Save". Meets AC-STOCK-001.1 to AC-STOCK-001.4.
- `saveStock` sends `PUT /stock/:id` with `{pieces: Number(form.pieces)}` and redirects (303) to `/stock?page=<page>&message=Saved.` through `goTo` in #[[file:packages/pages/src/forms.ts]]. Meets AC-STOCK-001.5. Because `Number('')` is 0, an empty field sends 0 (AC-STOCK-001.6, flagged on the feature page).
- Failures: a `Refused` from the catalogue is shown on the desk page "That did not work" with the message and status. A call that takes longer than 10 seconds, or fails to connect, becomes `Refused('no_answer', "A part of the shop (catalogue) does not answer at the moment. Please try again in a minute.", 503)` in #[[file:packages/common/src/neighbour.ts]]. Meets REQ-STOCK-006.

### Catalogue: HTTP routes

- #[[file:services/catalogue/src/routes.ts]]: `GET /products` and `GET /products/:id` return `ShownProduct` values (with `inStock` and `stockWords`) from #[[file:services/catalogue/src/shown-product.ts]]. `PUT /stock/:id` reads `pieces`; if it is not a whole number or below 0 it throws `wrongInput` (400, "Please enter a whole number of pieces."); if the product is not in the table `products` it throws `notFound('product')` (404, "We do not know this product.", #[[file:packages/common/src/refused.ts]]); then it calls `setPieces`. Meets AC-STOCK-001.8 and AC-STOCK-001.9.
- The filter `onlyInStock` (`?stock=yes`) is in #[[file:services/catalogue/src/browse.ts]]; the page #[[file:apps/shop-web/src/pages/browse.ts]] shows the checkbox "Only what is in stock" and the words on each card. Meets AC-STOCK-002.8.
- The product page #[[file:apps/shop-web/src/pages/product.ts]] shows `stockWords` and not the number, and shows the form with the field "Pieces" and the button "Add to basket" only when `inStock` is not 0. Meets AC-STOCK-002.5 to AC-STOCK-002.7.

### Catalogue: stock module

#[[file:services/catalogue/src/stock.ts]] holds the whole stock logic:

- `piecesOf(stock, productId)` returns the record's `pieces`, or 0 when there is no record. Meets AC-STOCK-002.4.
- `FEW = 5` and `stockWords(pieces)` return "Sold out" for 0, "Only a few left" for 1 to 4 and "In stock" from 5. Meets AC-STOCK-002.1 to AC-STOCK-002.3.
- `setPieces(stock, productId, pieces)` changes an existing record to `{...s, pieces}` — `takenBy` stays as it is — or puts a new record `{id: productId, pieces, takenBy: {}}`. Meets AC-STOCK-001.10 and AC-STOCK-001.11, and AC-STOCK-004.5 together with `piecesOf`.
- `takeForOrder(stock, orderId, lines)` takes the pieces of one order all or none. For each line it runs one locked change of the record: if `takenBy[orderId]` is already there the line counts as there and nothing is taken; if `pieces < quantity` the line is not taken; otherwise `pieces` goes down by the quantity and `takenBy[orderId]` is set to it. When any line is missing it calls `giveBack` for all lines it took, and returns the product ids that were missing. Meets AC-STOCK-003.1, AC-STOCK-003.2, AC-STOCK-003.3, AC-STOCK-003.5 and AC-STOCK-003.9.
- `giveBack(stock, orderId, lines)` removes `takenBy[orderId]` and adds that number back to `pieces` (0 when the order took nothing), so a release for an order that took nothing changes no number. Meets AC-STOCK-003.6 and AC-STOCK-003.7.

### Catalogue: listeners

#[[file:services/catalogue/src/stock-question.ts]], registered in #[[file:services/catalogue/src/main.ts]], listens as the 'stock' listener:

- `order.to-check`: takes the pieces with `takeForOrder` and sends `stock.answered` with the missing product ids. Meets AC-STOCK-003.1 to AC-STOCK-003.3 and AC-STOCK-003.5.
- `stock.to-release`: calls `giveBack`. Meets AC-STOCK-003.6 and AC-STOCK-003.7.
- `return.arrived`: returns at once when `isDamaged`; otherwise, for each line, reads the product and, only when it exists and its category is not `plants`, sets the stock to the current pieces plus the returned quantity. Meets AC-STOCK-004.1 to AC-STOCK-004.5.

No other part writes the table `stock`: a search of the code for the table's name and for `setPieces`, `takeForOrder` and `giveBack` finds only #[[folder:services/catalogue/src]], and the code graph lists no caller of the table name. The orders service only sends the queue messages above; the desk writes through `PUT /stock/:id`.

## Data Models

- `Stock` record in the table `stock` (#[[file:db/001-tables.sql]]): `id` — the product's id; `pieces` — whole number, 0 or more, the pieces in the hall without the ones set aside; `takenBy` — a map from order id to the number of pieces that order has set aside. No record for a product means 0 pieces. (REQ-STOCK-005)
- `ShownProduct` (#[[file:services/catalogue/src/shown-product.ts]]): the product plus `inStock` (`pieces`) and `stockWords`.
- Queue messages (#[[file:packages/common/src/events.ts]]): `order.to-check` `{orderId, lines}` and `stock.to-release` `{orderId, lines}`; `stock.answered` `{orderId, missing: string[]}`; `return.arrived` `{returnId, orderId, amount, lines, isDamaged, email}`. The listeners list names 'stock' for `order.to-check`, `stock.to-release` and `return.arrived`, and 'orders' for `stock.answered`.

## Error Handling

- A number that is not a whole number or is below 0 is refused with 400 `wrong_input` and the message "Please enter a whole number of pieces."; an unknown product with 404 `not_found` and "We do not know this product."; nothing is stored. (AC-STOCK-001.8, AC-STOCK-001.9)
- A person who is not signed in at the desk gets the sign-in form and status 401, and nothing is sent to the catalogue. (AC-STOCK-001.7)
- A catalogue that does not answer within 10 seconds (or cannot be reached) produces 503 `no_answer` with the message "A part of the shop (catalogue) does not answer at the moment. Please try again in a minute." and the desk shows the page "That did not work". (REQ-STOCK-006)
- A product without a stock record counts as 0 pieces for the shop, is reported missing when an order asks for it (#[[file:packages/common/src/table.ts]]: `change` returns null for a missing record), and gets a record when the desk saves a count or a return puts pieces back.
- Two orders asking for the last piece: `takeForOrder` changes each product record in its own transaction with `select … for update` (#[[file:packages/common/src/postgres-table.ts]]), so the second order reads the record after the first and finds too few pieces. Two colleagues saving the same product are serialised in the same way and the number saved last stays. (AC-STOCK-003.8, AC-STOCK-001.12)
- The queue delivers at least once: a message is removed only after the work succeeded, and a service that stops in the middle works it again (#[[file:packages/common/src/valkey-queue.ts]]). `takeForOrder` remembers the order in `takenBy`, so a second working takes nothing more; `giveBack` adds 0 when the hold is gone; the `return.arrived` handler keeps no mark of a return, so the same message worked twice would add the returned pieces twice. This is not changed here; it is noted for a decision.
- A damaged return and a return of a live plant add nothing to the stock. (AC-STOCK-004.2, AC-STOCK-004.3)

## Testing Strategy

Unit and integration tests in the repository already check most of the rules (they are not run here):

- The three words and the limit 5: test/catalogue.test.ts ("words for the stock and for the time to plant"). (AC-STOCK-002.1 to AC-STOCK-002.3)
- The desk saves a count and sees "Saved.": test/pages.test.ts (the walk from the first page to the order and to the desk). (AC-STOCK-001.5, AC-STOCK-001.7)
- Taking pieces and giving all of them back when one product is sold out, including the order being cancelled by the orders service: test/order.test.ts. (AC-STOCK-003.1 to AC-STOCK-003.3, AC-STOCK-003.9)
- Releasing pieces on a cancellation while the hall counts and after 24 hours without payment: test/cancel-order.test.ts; after three refused cards: test/payment.test.ts. (AC-STOCK-003.6)
- Putting a returned good back (+1 piece, count 9) and leaving a damaged return out (count stays 8): test/returns.test.ts. (AC-STOCK-004.1, AC-STOCK-004.2)

No test covers, and a person should check by hand or add one: AC-STOCK-001.3, 001.4, 001.6, 001.8 to 001.12; AC-STOCK-002.4 to 002.8 (except the filter used in catalogue.test.ts); AC-STOCK-003.4, 003.5, 003.7, 003.8; AC-STOCK-004.3 to 004.5; the rule REQ-STOCK-005; the 10-second timeout of REQ-STOCK-006.