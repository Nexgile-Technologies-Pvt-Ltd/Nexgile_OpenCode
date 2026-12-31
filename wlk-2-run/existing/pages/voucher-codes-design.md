---
inclusion: manual
kind: system-design
scope: feature
feature: voucher-codes
---

# Voucher codes design

This is the design of the feature **Voucher codes**. It is part of [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers).

## Purpose

Voucher rules live in #[[file:services/basket/src/vouchers.ts#L1-L40]] and are applied by the Basket service while pricing a basket #[[file:services/basket/src/priced-basket.ts#L16-L28]]. The basket page shows the voucher row and the voucher form #[[file:apps/shop-web/src/pages/basket.ts#L8-L34]].

## Used by

- **Basket service:** `POST /baskets/:id/voucher` validates and stores a code; `DELETE /baskets/:id/voucher` clears it; `POST /baskets/:id/ordered` marks it used #[[file:services/basket/src/routes.ts#L32-L58]].
- **Shop basket page:** submits the voucher code and removes it when the field is empty #[[file:apps/shop-web/src/pages/basket.ts#L21-L34]].
- **Orders:** receives the voucher code and worth from the ordered basket and stores them on the order #[[file:services/orders/src/place-order.ts#L37-L43]].

## Components and interfaces

- `codeOf(typed)` trims and uppercases the code #[[file:services/basket/src/vouchers.ts#L18-L18]].
- `whyNot(voucher, goods, customerId, clock)` checks in order: unknown code, last day passed, customer already in `usedBy`, goods below minimum #[[file:services/basket/src/vouchers.ts#L20-L27]].
- `worthOf(voucher, goods)` returns the smaller of the goods total and either the percentage calculated by `percentOf` or the fixed amount #[[file:services/basket/src/vouchers.ts#L29-L32]]; `percentOf` rounds to a whole cent #[[file:packages/common/src/money.ts#L9-L10]].
- `markUsed(vouchers, code, customerId)` changes the voucher row atomically and refuses a duplicate customer #[[file:services/basket/src/vouchers.ts#L34-L40]].
- The voucher routes refuse with `voucher_refused` when the code does not count, or `voucher_used` when `markUsed` finds an existing use #[[file:services/basket/src/routes.ts#L32-L38]] and #[[file:services/basket/src/vouchers.ts#L36-L38]].

## Data model

- Table `vouchers` is declared in #[[file:db/001-tables.sql#L5]] with id text primary key and data jsonb.
- `Voucher` is `{ id, worth: { percent } | { amount }, from, until, usedBy }` #[[file:services/basket/src/vouchers.ts#L6-L16]]. `id` is the code in capitals, `from` the minimum goods in cents, `until` the last day as `YYYY-MM-DD`, and `usedBy` the list of customer ids #[[file:services/basket/src/vouchers.ts#L7-L15]].
- Sample rows are seeded in #[[file:tools/seed/people.ts#L11-L15]]; they are sample data, not a configuration table.
- The only writer of `vouchers` is the Basket service, through `markUsed` #[[file:services/basket/src/vouchers.ts#L35-L39]]; the code graph returned no callers for `vouchers`, and a search by table name shows no other writer in the repository. Orders calls the basket endpoint #[[file:services/orders/src/place-order.ts#L37-L38]].

## Error handling

- Unknown, expired, already-used and below-minimum vouchers return the exact customer messages in #[[file:services/basket/src/vouchers.ts#L21-L26]].
- A refusal from `POST /baskets/:id/voucher` is caught by the shop POST route and redirected back to the basket with the message #[[file:apps/shop-web/src/routes.ts#L16-L32]].
- If the voucher is stored but stops counting later, pricing returns `whyNot` for the voucher row and sets `worth` to 0 #[[file:services/basket/src/priced-basket.ts#L23-L24]] and the basket page prints that reason #[[file:apps/shop-web/src/pages/basket.ts#L10-L10]].
- When marking the voucher fails during ordering, the removed basket is stored again #[[file:services/basket/src/routes.ts#L50-L56]].

## Testing

- Tests cover the last day, minimum goods, duplicate customer, unknown code, cap at goods, percentage rounding and the voucher being used by an order #[[file:test/vouchers.test.ts#L8-L29]].
- No test in the repository is skipped or disabled.
- These tests were not run for this document.

## Decisions and open points

- Percentages are rounded to the nearest cent by `Math.round` #[[file:packages/common/src/money.ts#L10-L10]]; no source explains the rounding choice.
- The last day is compared with the UTC date #[[file:services/basket/src/vouchers.ts#L23-L23]]; the time zone is flagged on the feature page.
- A voucher's use is not removed anywhere after it is recorded #[[file:services/basket/src/vouchers.ts#L34-L39]]; the customer-service interview raises the return-on-cancellation question, flagged on the feature page.