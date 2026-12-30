# Quillfern shop

The web shop of Quillfern: plants, seeds, bulbs, garden tools and raised beds. A made-up company.

| Folder | What it is |
| --- | --- |
| `apps/shop-web` | The shop as customers see it |
| `apps/desk` | The desk of customer service |
| `services/catalogue` | Products, prices, search, stock |
| `services/basket` | Baskets, vouchers, the price of the delivery |
| `services/orders` | Orders until they are shipped, cancelled or sent back; a round every 30 seconds |
| `services/payments` | Cards, payments and refunds, through Brackenpay |
| `services/accounts` | Customers, sign-in, and every email of the shop |
| `packages/common` | What all services share: records, the queue, money, time |
| `packages/pages` | HTML for the two apps |
| `db` | The tables |
| `tools` | Fills an empty database, and stands in for Brackenpay |

The services ask each other over HTTP and tell each other what happened through a queue (`packages/common/src/events.ts`).

    docker compose up      # the shop: http://localhost:8800, the desk: http://localhost:8801
    bun test               # needs neither the database nor the queue

How the shop is used stands in the handbook.
