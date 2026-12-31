---
inclusion: manual
kind: system-design
scope: feature
feature: reporting-damaged-goods
---

# Reporting damaged goods design

This is the design of the feature page Reporting damaged goods.

## Overview

A damaged return is a return that the customer marks with the checkbox **It arrived damaged** and a picture on the page of the shipped order. The feature has no files of its own: its code sits in the shared return files of the Orders service and the shop order page. Its rules are the seven-day limit from the shipment time, the required picture, and the exception that allows a live plant to come back only this way. The page meets REQ-RET-DAMG-001 (report damaged pieces), REQ-RET-DAMG-002 (live plants only when damaged) and the rules REQ-RET-DAMG-003 and REQ-RET-DAMG-004. What the desk shows of the picture stands on [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk); not putting damaged goods back into stock stands on [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall); the refund on [Getting a refund](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/getting-a-refund).

## Modules and Files

- #[[file:services/orders/src/returns.ts]]: `checkMayComeBack` (lines 34-40) checks the shipment time and the picture for a damaged return; `announceReturn` (lines 42-56) applies the live-plant rule, builds the lines and stores `isDamaged` and `picture` on the return (line 53); `returnArrived` and `listenToRefunds` (lines 59-71) change only the status and leave the picture and damage flag alone.
- #[[file:apps/shop-web/src/pages/order.ts]]: the return form has the checkbox and file field (line 29) and `sendBack` sends `isDamaged: form.damaged === 'yes'` and the picture (lines 77-83).
- #[[file:packages/pages/src/forms.ts]]: turns a multipart file into a `data:<media type>;base64,<content>` address (line 1) and reads the form fields (lines 4-8).
- #[[file:services/orders/src/routes.ts]]: `POST /orders/:id/returns` receives the `WantedReturn` body and calls `announceReturn` (line 61).
- **Folder** #[[folder:services/orders/src]] and #[[folder:apps/shop-web/src]].
- Related code of other features: the stock listener in #[[file:services/catalogue/src/stock-question.ts]] lines 14-20 skips every damaged return, and the desk page in #[[file:apps/desk/src/pages/order.ts]] line 15 shows the picture; both are described on their own pages.

## Interfaces

- `POST /orders/:id/returns` with the customer header takes `WantedReturn` `{ lines, isDamaged, picture? }`. The shop page sends `isDamaged: true` when the checkbox named `damaged` has the value `yes`, and otherwise `false`; `picture` is the file field named `picture` as a data address, or an empty text for an empty file.
- `announceReturn(order, wanted, clock)` first runs `checkMayComeBack`. With `wanted.isDamaged` true it refuses when `daysSince(order.shippedAt, clock) > 7` (409 `too_late`, "Please tell us about damage within 7 days.") and when the picture is not a text beginning `data:image/` (400 `wrong_input`, "Please add a picture of the damage."). With `isDamaged` false it applies the 30-day rule instead (see [Sending goods back](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/sending-goods-back)).
- For each chosen line a product of the category `plants` with `isDamaged` false is refused with 409 `plants_stay` and "We take plants back only when they arrived damaged.". With `isDamaged` true no category is refused.
- On success the `Return` is stored with `isDamaged`, `picture` (the picture or `null`), `lines` and `amount`, and the shop redirects to the order page with "Please write <return number> on your parcel.".

## Data Models

The record is the shared `Return` in #[[file:services/orders/src/returns.ts]] lines 13-25, stored in the `returns` table (#[[file:db/001-tables.sql]] line 7). The fields this feature decides:

| Field | Type | Rule |
| --- | --- | --- |
| `isDamaged` | boolean | true only when the checkbox `damaged=yes` was sent |
| `picture` | string or null | the data address beginning `data:image/`; `null` when the field is empty or absent on a non-damaged return |
| `lines` | `OrderLine[]` | the chosen quantity per ordered product; a live plant is allowed only when `isDamaged` is true |
| `status` | `'announced' \| 'arrived' \| 'refunded'` | starts `announced`; later changes do not touch `isDamaged` or `picture` |

The picture is kept inside the return document in the `returns` table as a base64 data address; the shop page creates it from the uploaded file and the desk prints it as the `src` of an image.

### What else changes this data

The code graph and a search for the table registration show the `returns` table is registered and written only by the Orders service (#[[file:services/orders/src/main.ts]] line 14, #[[file:services/orders/src/returns.ts]]). No other program changes a return's `isDamaged` or `picture`; the stock listener only reads the event, not the table.

## Algorithms and Logic

1. **Days to the moment.** `daysSince(iso, clock)` divides the milliseconds between `clock.now()` and the ISO time by one day of 24 hours (#[[file:services/orders/src/returns.ts]] line 32). The limit is compared with `>` (`DAMAGE_DAYS` = 7, line 11 and line 37), so a damaged return announced exactly 7 days after `shippedAt` is accepted and one announced 7 days plus any time is refused (REQ-RET-DAMG-001.6, AC-RET-DAMG-001.7, REQ-RET-DAMG-003). `shippedAt` is written when the order is marked shipped in #[[file:services/orders/src/ship-order.ts]] line 16.
2. **Picture check.** The customer's file is sent by the shop as `data:<file.type>;base64,...` or `''` for an empty file (#[[file:packages/pages/src/forms.ts]] line 1). The Orders service accepts it only when it starts with `data:image/` (returns.ts line 38); this accepts any image media type and any size, and refuses a missing field, an empty file and a non-image type with the same 400 message (AC-RET-DAMG-001.4, .5, .8).
3. **Live plants.** The line check refuses a product of the category `plants` when `wanted.isDamaged` is false (returns.ts line 47); when it is true the same condition is false, so the line is accepted like any other and keeps the ordered name, price, category and chosen quantity (returns.ts lines 45-51, AC-RET-DAMG-002.1 to .4). A damaged return with several products accepts all lines because the damage flag belongs to the whole return.
4. **Storage.** The return record stores `isDamaged: wanted.isDamaged` and `picture: wanted.picture || null` (returns.ts line 53, AC-RET-DAMG-001.9 and .10). Status changes in `returnArrived` and `listenToRefunds` spread the existing record and change only `status` (returns.ts lines 61-64 and 70, REQ-RET-DAMG-004).
5. **Refused drafts.** All checks throw before `returns.put(made)` (returns.ts lines 42-54); a refused damaged return stores no record and the customer gets no return number (REQ-RET-001.13 of [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds)).

## Error Handling

| Condition | Code | Status | Message | Where |
| --- | --- | --- | --- | --- |
| More than 7 days after shipment | `too_late` | 409 | Please tell us about damage within 7 days. | returns.ts line 37 |
| Picture missing, empty or not `data:image/` | `wrong_input` | 400 | Please add a picture of the damage. | returns.ts line 38 |
| Live plant without the damage flag | `plants_stay` | 409 | We take plants back only when they arrived damaged. | returns.ts line 47 |
| Order not shipped | `not_shipped` | 409 | This order has not left our hall yet. | returns.ts line 35 |
| Order not the customer's or unknown | `not_found` | 404 | We do not know this order. | #[[file:services/orders/src/who-asks.ts]] lines 10-20 |

A shop POST that is refused returns to the referring order page with the message in the address (#[[file:apps/shop-web/src/routes.ts]] lines 14-35). The Orders service is called by the shop app; if it does not answer, the shop shows its error page.

What is only on paper: the handbook says the seven days and the picture exist so the shop can claim the money back from Dapplepost; no code makes that claim. A decision on SHP-23 says an opened bag of seeds is not taken back and the customer reads this before sending; no code checks opened bags or shows such a notice.

## Testing Strategy

- #[[file:test/returns.test.ts]] lines 39-46 prove the live-plant refusal without damage (`plants_stay`), the picture refusals for an absent, empty and non-image picture (`wrong_input`), and the refusal after 7 days plus one millisecond (`too_late`).
- #[[file:test/returns.test.ts]] lines 48-56 prove that a damaged return of a rake is refunded and the picture is kept, and that the damaged piece is not added to the stock (the stock stays at 8).
- #[[file:test/pages.test.ts]] lines 55-80 prove that the shop form with `damaged=yes` and a PNG file creates a return and shows "Please write R-", and that the desk shows the picture with the alternative text "The damage".
- Not covered by a test: the acceptance of a damaged return announced exactly at 7 days, the acceptance of a damaged live plant, and a refused damaged return storing nothing. These are read from the code above.

## How this design meets the criteria

| Criterion | Where met |
| --- | --- |
| AC-RET-DAMG-001.1 | Form checkbox and file field #[[file:apps/shop-web/src/pages/order.ts]] line 29 |
| AC-RET-DAMG-001.2 | `isDamaged: form.damaged === 'yes'`, order.ts line 81 |
| AC-RET-DAMG-001.3 | Same expression is false when unticked, order.ts line 81 |
| AC-RET-DAMG-001.4 | `inAnAddress` and `typed` #[[file:packages/pages/src/forms.ts]] lines 1 and 6-7 |
| AC-RET-DAMG-001.5 | Empty file gives `''`, forms.ts line 1 |
| AC-RET-DAMG-001.6 | `DAMAGE_DAYS = 7`, `daysSince`, and `>` check in #[[file:services/orders/src/returns.ts]] lines 11, 32, 36-38 |
| AC-RET-DAMG-001.7 | `too_late` refusal returns.ts line 37; 409 #[[file:packages/common/src/refused.ts]] line 3; test returns.test.ts lines 44-45 |
| AC-RET-DAMG-001.8 | Picture check returns.ts line 38; 400 refused.ts line 10; test returns.test.ts line 43 |
| AC-RET-DAMG-001.9 | `isDamaged` stored on the return, returns.ts line 53 |
| AC-RET-DAMG-001.10 | `picture` stored on the return, returns.ts line 53 |
| AC-RET-DAMG-002.1 | Plant check returns.ts line 47; 409 refused.ts line 3; test returns.test.ts lines 40-42 |
| AC-RET-DAMG-002.2 | Damage checks returns.ts lines 36-38 and plant condition line 47 |
| AC-RET-DAMG-002.3 | Per-line map with the plant condition only when not damaged, returns.ts lines 45-51 |
| AC-RET-DAMG-002.4 | Line keeps the ordered fields with the chosen quantity, returns.ts line 50 |
| REQ-RET-DAMG-003 | `daysSince` and check returns.ts lines 32 and 36-37; `shippedAt` #[[file:services/orders/src/ship-order.ts]] line 16 |
| REQ-RET-DAMG-004 | Status changes spread the record and change only `status`, returns.ts lines 61-64 and 70 |