---
inclusion: manual
kind: system-design
scope: feature
feature: preparing-and-packing-an-order
---

# Preparing and packing an order design

This is the design of the feature **Preparing and packing an order**.

## Overview

The catalogue service answers whether every piece of an order is in the hall, takes the pieces for the order out of the stock records all at once or not at all, and answers with the products that are missing. An order with a missing product is cancelled as a whole. While an order waits for its card after a refusal, its pieces stay set aside until the order is paid or ends, 24 hours after the first refusal at the latest. When an order that took pieces ends before it is shipped, the pieces go back to the hall. There is no packing state, no packing list and no partial parcel. The stock records and the desk's count are described on Stock in the hall, the order statuses after the stock answer on Orders being checked and confirmed, the customer emails on Emails about orders and returns on Returns and refunds. The main files are #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock-question.ts]]; the code stands in #[[folder:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src]].

## Architecture

```mermaid
flowchart LR
  O["Orders: oneRound"] -->|order.to-check| C["Catalogue: answerStockQuestions"]
  C --> S["Stock table: takeForOrder"]
  S -->|stock.answered| O
  O -->|stock.to-release| C
  C -->|giveBack| S
  O -->|cancelOrder after 24 h| K["Orders: cancelOrder"]
  K -->|stock.to-release| C
```

The boxes are the orders sender of order.to-check, the catalogue listeners in answerStockQuestions, the stock table with takeForOrder and giveBack, the orders sender of stock.to-release, and the cancellation step of the orders service.

## Components and Interfaces

### Taking pieces
`takeForOrder(stock, orderId, lines)` in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L25-L42]] runs for each line in order:

- changes the product's stock record under a row lock through `stock.change` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L31]];
- when `takenBy[orderId]` is set, counts the line as filled without changing anything #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L32]];
- when `pieces < line.quantity`, leaves the record and marks the line missing #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L33]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L37-L38]];
- otherwise subtracts `line.quantity` from `pieces` and records `takenBy[orderId] = line.quantity` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L34-L35]].

When any line is missing it calls `giveBack(stock, orderId, taken)` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L40]] and returns `{ missing }` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L41]]. A product with no stock record makes `stock.change` return null without running the callback, so the line is missing #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L31-L38]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L17-L18]].

`giveBack(stock, orderId, lines)` in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L44-L52]] changes each product's record: it removes `orderId` from `takenBy` and adds the removed quantity to `pieces` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L47-L49]]. With no record for the order it adds 0 and removes nothing.

### The catalogue listeners
`answerStockQuestions` in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock-question.ts#L7-L21]] is registered in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/main.ts#L14]] and listens to:

- `order.to-check` (listener `stock` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L33]]): calls `takeForOrder` and sends `stock.answered` with `{ orderId, missing }` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock-question.ts#L8-L11]].
- `stock.to-release` (listener `stock` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L34]]): calls `giveBack` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock-question.ts#L12]].
- `return.arrived` (listener `stock` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L43]]): described on Returns and refunds; it writes non-plant, non-damaged pieces back with `setPieces` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock-question.ts#L14-L20]].

### Who sends the release and when
- A refused order that ends, by the customer's cancellation or by the worker's 24-hour wait, sends `stock.to-release` at once in `cancelOrder` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L18-L19]].
- An order cancelled while the hall is checking gets its pieces back through `stock.answered`: when nothing is missing the orders service sends `stock.to-release` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L11]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L18]]; when something is missing `takeForOrder` has already given back the pieces #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L40]].

### The wait of a refused order
The waiting time of a refused order is `WAIT_FOR_CARD_MS` = 24 hours #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L7-L8]]; on a refusal the order gets `waitsUntil = o.waitsUntil ?? after(clock, WAIT_FOR_CARD_MS)`, so the first refusal sets it and later refusals keep it #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L16]]. Payment moves the order to paid and clears `waitsUntil` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L15]]; until then no `stock.to-release` is sent, because that message is sent only inside `cancelOrder` for a refused order or by the stock answer for a cancelled order #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/cancel-order.ts#L19]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L18]]. The worker cancels the refused order when the waiting time is at or before now #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/worker.ts#L20]], and the third refusal cancels it at once #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L20]]. When an order is paid, the listener sends `payment.to-return` or `order.paid`, and no stock listener receives either #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L18-L19]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L38-L39]].

## Data Models

`Stock` in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L4-L9]] is the record in table `stock` #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L3]]: `id` is the product id, `pieces` the pieces in the hall (not counting the pieces set aside), `takenBy` the map from order id to the quantity that order took. `setPieces` keeps `takenBy` when the desk counts the pieces #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L20-L23]].

Queue messages: `order.to-check` is `{ orderId, lines }` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L13]], `stock.answered` is `{ orderId, missing: string[] }` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L16]] and `stock.to-release` is `{ orderId, lines }` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L15]].

## Error Handling

- Product has no stock record: `takeForOrder` marks the line missing #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L31-L38]]; `giveBack` changes nothing because `change` returns null #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L47]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L17-L18]].
- Two orders ask for the last pieces: `stock.change` locks the row in a transaction #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L16-L22]]; the first lowers `pieces`, the second reads the lowered value and marks the line missing. There is no ordering by the time an order was placed.
- A repeated `order.to-check` for the same order: `takenBy[orderId]` makes each line already taken count as filled and leaves the record unchanged #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L32]].
- A repeated `stock.to-release`: the order's entry is gone after the first, so the second adds 0 #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L48-L49]].
- An order cancelled while it was being checked: the `wasCancelled` flag in the orders answer listener stops a second cancellation message and sends the release when nothing was missing #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L11]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/stock-answer.ts#L18-L20]].
- A listener that throws: the Valkey queue retries the message with a growing wait up to 60 seconds and keeps it until it finishes #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L29-L40]]. Because repeats are expected, taking and giving back are idempotent.
- A refused order that is paid keeps its pieces: the payment path sends no stock message #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/payment-answer.ts#L18-L19]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L38-L39]].

## What else changes this data

Searched the code for the table `stock` (`table('stock')` and `stock.`); the code graph has no symbol for the table use (`nxgraph_callers` returned only an unrelated symbol named stock). The table `stock` is also changed by:

- the desk's stock page through the catalogue route `PUT /stock/:id` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/routes.ts#L33-L39]], reached from #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/routes.ts#L38]], which calls `setPieces` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L20-L23]]; this is described on Stock in the hall;
- the `return.arrived` listener for returned goods that are not damaged and not plants #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock-question.ts#L14-L20]], described on Returns and refunds;
- the seed tool #[[file:quillfern-dev18-jdkql/quillfern-shop//tools/seed.ts#L51]];

and read by the product pages through #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/shown-product.ts#L16-L19]] and `piecesOf` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L11-L13]]. None of these sets `takenBy`; only `takeForOrder` and `giveBack` touch it.

## Testing Strategy

- #[[file:quillfern-dev18-jdkql/quillfern-shop//test/order.test.ts#L19-L29]]: one product at 0 pieces cancels the whole order with reason `Sold out: rake`, puts the other product's pieces back and charges nothing; proves AC-ORDER-PACK-001.5, AC-ORDER-PACK-001.7 and AC-ORDER-PACK-003.7 through the release path.
- #[[file:quillfern-dev18-jdkql/quillfern-shop//test/cancel-order.test.ts#L26-L37]]: cancelling an order while the hall checks it gives the pieces back; proves AC-ORDER-PACK-002.8.
- #[[file:quillfern-dev18-jdkql/quillfern-shop//test/cancel-order.test.ts#L39-L49]]: a refused order keeps its pieces (7 of 10 after the check), stays refused at 24 hours minus 1 minute and is cancelled 1 minute later with its pieces back; proves AC-ORDER-PACK-003.1, AC-ORDER-PACK-003.2 and AC-ORDER-PACK-003.5.
- #[[file:quillfern-dev18-jdkql/quillfern-shop//test/payment.test.ts#L22-L29]]: a refused card can be followed by another one and the order becomes paid; proves AC-ORDER-PACK-003.4.
- #[[file:quillfern-dev18-jdkql/quillfern-shop//test/payment.test.ts#L31-L40]]: after the third refusal the order is cancelled with `The card was refused three times` and its pieces are back; proves AC-ORDER-PACK-003.6.
- #[[file:quillfern-dev18-jdkql/quillfern-shop//test/payment.test.ts#L49-L62]]: a silent Brackenpay is asked again after 1, 5 and 15 minutes and the card then counts as refused; the orders side of that answer is described on Paying for an order by card.
- Checked by reading only: two orders asking for the last piece at once (AC-ORDER-PACK-001.12), a product with no stock record (AC-ORDER-PACK-001.6, AC-ORDER-PACK-002.6), a repeated check or release (AC-ORDER-PACK-001.11, AC-ORDER-PACK-002.5), a later refusal keeping the waiting time (AC-ORDER-PACK-003.3) and a paid order sending no release (AC-ORDER-PACK-003.8).
- The tests run with `bun test` without database or queue #[[file:quillfern-dev18-jdkql/quillfern-shop//README.md#L22]].

## Decisions

- Taking the pieces of an order all at once or not at all is the choice stated in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock.ts#L25]]; the handbook promises the opposite, a partial parcel, and that difference is a flag on the feature page. No record says why the code chose all-or-nothing.
- The 24-hour waiting time and the three tries come from ticket SHP-21.
- There is no packing list or packed state in the code; ticket SHP-40 ("A list for the hall of what to pack", In Progress) asks for one and is not built.

## What is not known

- Why the shop takes all pieces or none when the handbook promises a partial parcel is not stated anywhere.
- Whether the last piece should go to the customer who ordered first (handbook section "10. What happens after the order") is not decided in code; the code gives it to whichever check runs first. Flag on the feature page.
- Whether the customer should get an email about the missing products is not decided by the code; the flag on the feature page names the difference from the handbook.