---
inclusion: manual
kind: system-design
scope: feature
feature: viewing-my-orders
---

# Viewing my orders design

This is the design of the feature Viewing my orders. It reads orders and returns; it changes nothing. The list and the page of an order are in the shop; the data comes from the orders service. The action forms on the page of an order belong to the features Following and changing orders, Cancelling an order, Changing the delivery address, Paying again after a refused card and Sending goods back.

## Overview

The feature meets AC-TRACK-LIST-001.1 to AC-TRACK-LIST-001.11 and AC-TRACK-LIST-002.1 to AC-TRACK-LIST-002.12 and the three rules REQ-TRACK-LIST-003 to REQ-TRACK-LIST-005. The shop pages are #[[file:apps/shop-web/src/pages/order.ts]]; the routes are in #[[file:apps/shop-web/src/routes.ts]] lines 44-45; the orders service answers in #[[file:services/orders/src/routes.ts]] lines 38-48 with the paging of #[[file:services/orders/src/order-list.ts]] and the access check of #[[file:services/orders/src/who-asks.ts]]. The emails about orders and the desk's pages are separate features.

## Architecture

The customer browser opens the shop; the shop asks the accounts service who is signed in and asks the orders service for the list or one order; the orders service reads the PostgreSQL tables orders and returns. The desk may call the same list and order routes with a colleague reference.

```mermaid
flowchart LR
  B["Customer browser"] --> S["Shop: My orders and order page"]
  S -->|"GET /orders, GET /orders/:id"| O["Orders service"]
  S -->|"GET /me with the session"| A["Accounts service"]
  D["Desk"] -->|"GET /orders?email, GET /orders/:id"| O
  O --> P[("PostgreSQL: orders, returns")]
```

The boxes are the customer browser, the shop pages My orders and the page of an order, the accounts service, the orders service, the desk application and the PostgreSQL tables orders and returns. The shop identifies the visitor from the session cookie in #[[file:apps/shop-web/src/visitor.ts]] lines 27-35 and sends the id as the header x-customer-id.

## Components and Interfaces

- **My orders page** — `orderList` in #[[file:apps/shop-web/src/pages/order.ts]] lines 48-55. It sends `GET /orders?page=N` with the customer header, shows ten rows under the columns Order, Day, Total and State, the message "You have not ordered anything yet." when the list is empty, and the links Newer and Older when a page before or after exists. It meets AC-TRACK-LIST-001.1 to AC-TRACK-LIST-001.6.
- **Page of an order** — `orderPage` in #[[file:apps/shop-web/src/pages/order.ts]] lines 34-46. It sends `GET /orders/:id` with the customer header and shows the state word, the lines, the sums (`sums` in #[[file:apps/shop-web/src/pages/basket.ts]] lines 8-11), the address, the heading "What happened" with the history entries, the returns, and the action forms of `whatCanBeDone` (lines 20-32). It meets AC-TRACK-LIST-002.1 to AC-TRACK-LIST-002.8 and AC-TRACK-LIST-002.12.
- **Shop routes** — #[[file:apps/shop-web/src/routes.ts]] lines 16-20 (`backWith`), line 32 (error page), lines 44-45 (GET /orders and GET /orders/:id). A refused GET with status 404 shows the page "Not found" with the refusal message and the link "To the first page"; another refusal shows "That did not work" with the refusal message and the refusal status. It meets AC-TRACK-LIST-002.9 and the timeout criteria.
- **Orders list** — `ordersOf` in #[[file:services/orders/src/order-list.ts]] lines 4 and 13-18. `ORDERS_ON_A_PAGE` is 10; it selects the records that match the customer id (or the email address for a colleague), sorts by `placedAt` descending, computes `pages = max(1, ceil(count / 10))` and clamps `page` to 1..pages after truncating the number. It returns `{ orders, page, pages }`. It meets AC-TRACK-LIST-001.1, AC-TRACK-LIST-001.2, AC-TRACK-LIST-001.7 to AC-TRACK-LIST-001.9.
- **Orders routes** — #[[file:services/orders/src/routes.ts]] lines 38-48. `GET /orders` uses the customer id when the header x-customer-id is present; otherwise it requires a colleague header (`onlyColleagues`) and uses the `email` query value; otherwise 404 "We do not know this page.". `GET /orders/:id` calls `orderFor`, then returns `{ ...order, returns: await returns.all({ orderId: order.id }) }`. It meets AC-TRACK-LIST-001.1, AC-TRACK-LIST-002.7, AC-TRACK-LIST-002.8 and AC-TRACK-LIST-002.9.
- **Who asks** — #[[file:services/orders/src/who-asks.ts]] lines 6-26. `orderFor` allows a request without a customer id only when it has a colleague id; otherwise the order must have the customer id of the request. A missing order and another customer's order both answer 404 "We do not know this order.". It meets AC-TRACK-LIST-002.9.
- **Errors over HTTP** — #[[file:packages/common/src/neighbour.ts]] lines 8-21. A call that fails or takes longer than 10 seconds becomes a refusal 503 "A part of the shop (orders) does not answer at the moment. Please try again in a minute.". It meets AC-TRACK-LIST-001.11 and AC-TRACK-LIST-002.11.

## Data Models

The feature reads the `Order` record of #[[file:services/orders/src/order.ts]] lines 8-41 (see the design of Following and changing orders for every field). The fields it shows are `id`, `placedAt`, `status`, `lines`, `goods`, `voucher`, `delivery`, `total`, `address`, `history` and `shippedAt` through the returns. The statuses are `submitted`, `checking`, `confirmed`, `refused`, `paid`, `shipped` and `cancelled`; the shop maps them to the words at #[[file:apps/shop-web/src/pages/order.ts]] lines 12-15. A `Return` of #[[file:services/orders/src/returns.ts]] lines 13-29 is shown with `id`, `amount` and `status`; the words for the three statuses are at #[[file:apps/shop-web/src/pages/order.ts]] line 16.

The times are stored as ISO 8601 strings in UTC. The list shows `placedAt.slice(0, 10)` as the day, and a history entry shows `shownTime` (`iso.slice(0, 10)` and `iso.slice(11, 16)`), that is YYYY-MM-DD HH:MM without a time zone (#[[file:apps/shop-web/src/pages/order.ts]] lines 18 and 53), meeting REQ-TRACK-LIST-003. Amounts are whole cents in the record and are shown by `shown` in #[[file:packages/common/src/money.ts]] line 7 as euros with two decimals, a space and the euro sign, meeting REQ-TRACK-LIST-004. Every word of the two pages is English, meeting REQ-TRACK-LIST-005.

### What else changes this data

The code graph has no nodes for the tables: calls with the names `orders` and `returns` returned only the type definitions and route dependencies. The list was therefore looked for by searching the code for the table names.

- **orders**: written by #[[file:services/orders/src/place-order.ts]] (line 46); changed by #[[file:services/orders/src/cancel-order.ts]] (lines 12-16), #[[file:services/orders/src/change-address.ts]] (lines 9-13), #[[file:services/orders/src/payment-answer.ts]] (lines 12-17), #[[file:services/orders/src/stock-answer.ts]] (lines 10-16), #[[file:services/orders/src/ship-order.ts]] (lines 11-17) and #[[file:services/orders/src/worker.ts]] (lines 14-17). #[[file:tools/seed.ts]] (line 37) writes sample orders into an empty database. The pages of this feature only read it.
- **returns**: written by #[[file:services/orders/src/returns.ts]] (lines 54, 61 and 70); read by #[[file:services/orders/src/routes.ts]] line 47 and #[[file:services/orders/src/returns.ts]] line 44. The pages of this feature only read it.

None of these writers changes the display rules of this feature; the words, formats and order of the list come from the page module.

## Error Handling

| Condition | What the person sees | Criterion |
| --- | --- | --- |
| No customer on the cookie | 303 to the sign-in page with the message "Please sign in first." and the page asked for as the way back; the accounts service failing is treated as not signed in (#[[file:apps/shop-web/src/visitor.ts]] line 30) | AC-TRACK-LIST-001.10, AC-TRACK-LIST-002.10 |
| Page asked below 1, missing or not a number | First page; the number falls back to 1 in the shop and is clamped to 1 in the service | AC-TRACK-LIST-001.7 |
| Page asked after the last | Last page | AC-TRACK-LIST-001.8 |
| No orders | "You have not ordered anything yet." and no table | AC-TRACK-LIST-001.4 |
| Another customer's order or unknown number | 404 "We do not know this order." from the orders service; page "Not found" with that message and "To the first page" | AC-TRACK-LIST-002.9 |
| Orders service silent for 10 seconds or failing | 503 "A part of the shop (orders) does not answer at the moment. Please try again in a minute."; a GET shows the page "That did not work" with the message and status 503 | AC-TRACK-LIST-001.11, AC-TRACK-LIST-002.11 |

## Testing Strategy

The repository holds these tests; none was run while writing this design.

- #[[file:test/pages.test.ts]] test "from the first page to the order, and what the desk sees of it" (lines 27-53) checks that My orders shows the order number (line 42) and that a cancelled order shows the message "Your order is cancelled." (line 43).
- #[[file:test/pages.test.ts]] test "the desk sees the picture of the damage, and every order of a customer" (lines 55-79) creates 11 orders and checks the second page of the desk list; the same `ordersOf` paging serves the customer list (AC-TRACK-LIST-001.2, AC-TRACK-LIST-001.8, AC-TRACK-LIST-001.9).
- #[[file:test/pages.test.ts]] test "whose session ended comes back to the order, not to its form" (lines 82-86) checks the sign-in way back to the page of the order (AC-TRACK-LIST-002.10).
- #[[file:test/order.test.ts]] test "somebody else sees the order as if it did not exist" (lines 49-56) checks that another customer gets not_found for the page of an order and an unknown order (AC-TRACK-LIST-002.9).

Checked by hand in the design: the state words and the column labels come from the mapping in the page module; no browser test checks each of the seven words or the empty state.

## Decisions

- Ten orders on a page, the newest first. Reason: ticket SHP-28 says "Ten on a page, the newest first."; the constant is #[[file:services/orders/src/order-list.ts]] line 4.
- An order of somebody else is answered as one that does not exist. Reason: ticket SHP-29, comment of 2 July 2025; the check is in #[[file:services/orders/src/who-asks.ts]] lines 10-14.
- The dates and times are printed as slices of the stored UTC time, without time zone. Reason not known beyond the code at #[[file:apps/shop-web/src/pages/order.ts]] lines 18 and 53.
- The page of an order shows its returns with the return status words, while the rules of returns belong to the Returns and refunds pages. Reason: the order page reads the returns in #[[file:services/orders/src/routes.ts]] line 47.
- The desk shows the stored status word while the shop shows the state words. Ticket SHP-38 (open) asks to unify them; the shop page keeps the words above.
- A text message when the parcel is at the door is promised in the handbook; no code sends one and the feature page records the difference at its Overview.