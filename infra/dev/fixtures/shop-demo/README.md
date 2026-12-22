# Corner shop

A small online shop in three parts:

- `src/catalog/`: the products, their stock, and search.
- `src/checkout/`: the cart, placing an order and charging the card.
- `src/accounts/`: signing up, signing in, sessions and the welcome mail.

`scripts/seed.ts` fills a development store with sample products. Run the shop's tests with `bun test`.
