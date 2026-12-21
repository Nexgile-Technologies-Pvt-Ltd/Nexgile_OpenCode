Shoppers can type a discount code at checkout and pay less.

- A code takes off either a percentage of the subtotal or a fixed amount.
- A percentage that does not come to whole cents is rounded down.
- The total never goes below zero.
- Shoppers type codes by hand: capital letters and spaces around the code must not matter.
- A code can have an end date. It works up to and including that moment, and is refused after it.
- A code can need a minimum subtotal. A cart that is exactly at the minimum qualifies.
- When a code is refused the price stays as it was, and the shopper is told why: the code does not exist, it has expired, or the cart is below its minimum.

The storefront team already calls `quote(cart, code, now)` from `src/index.ts`. Its types are in `src/types.ts` and are agreed with them, so they must not change. Marketing keeps the codes in `data/codes.json`.
