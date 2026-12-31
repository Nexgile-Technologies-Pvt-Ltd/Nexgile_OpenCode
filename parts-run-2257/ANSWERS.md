# Ten questions to the pages of the parts

The nine pages beside this file (seven parts and two shared folders, without the overview and without any page of a feature), given whole to deepseek-flash with one question at a time. Run of #2257 on `588c935ad9`, 31 December 2026.

## 1. Which part puts the pieces of a returned parcel back on the shelf, and which pieces does it not put back?

**Catalogue** does, on the `return.arrived` event Orders sends when a parcel arrives at the desk (#[[file:.../services/catalogue/src/stock-question.ts#L13-L20]]).

It adds `quantity` to stock only for products that exist and are **not `plants`**. It puts nothing back when the return is marked damaged; and it skips `plants` even if undamaged — "because a fern came back brown after six days and was sold again" (SHP-25). Products that do not exist are skipped too. No message goes out afterwards.

## 2. Brackenpay gives no answer when a card is to be charged. What happens, step by step?

Charging waits at most 10 seconds per Brackenpay call; a timeout, network error or status of 500 or more is `NoAnswer`. The payment stays `waiting`, and nothing is refused yet. Payments' ask-again loop runs every 15 seconds and asks Brackenpay again after 1, 5 and 15 minutes, reusing the same charge reference `<order number>/<try>` (Brackenpay charges a reference only once). After that silence it marks the payment `refused` with "The card service did not answer" and sends `payment.answered` to Orders; Orders then treats it as a refusal: status `refused`, one 24-hour wait set once, cancel if `triesLeft === 0`, otherwise `order.refused`. The pages do not say whether silence counts as a used try.

## 3. A customer cancels an order while the hall is still being asked whether the pieces are there. How do the pieces come back?

The hall still answers `stock.answered`. If the order was cancelled meanwhile and the answer is complete, Orders sends `stock.to-release` to Catalogue. Catalogue’s `giveBack` then puts back exactly the quantity recorded in `takenBy[orderId]` (0 if none) and removes that entry. If the hall answered that pieces were missing, `takeForOrder` had taken none or rolled back its lines, so there is nothing to release.

## 4. Which part writes the emails of the shop, where do they stand, and what sends them out?

**Accounts** writes every email of the shop as a row in the `messages` table. The rows stand in the shared PostgreSQL database; each holds an id, recipient (`to`), time, subject and text. Accounts itself never sends them and holds no delivery state.

The **mail server** sends them out: it reads the `messages` table and takes messages from there. It is outside the system, and the pages do not say how often it reads, whether it deletes or marks rows, or what it retries. Accounts removes no `messages` rows.

## 5. One of two products of an order is sold out. What becomes of the order, of the pieces of the other product, and of the money?

The whole order is cancelled, not partly fulfilled. Catalogue’s `takeForOrder` takes every line or none: if one product is missing, it calls `giveBack` for any pieces already taken, so the other product’s pieces return to stock. Orders marks the order `cancelled` with `Sold out: <names>`, appends history and sends `order.cancelled`; Accounts writes the cancellation email with its reason. No `order.confirmed` is sent, so Payments is not asked to charge and there is no charge to refund. If a payment nevertheless arrives after cancellation, Orders sends `payment.to-return`, and Payments refunds the whole total to the stored card.

## 6. A customer presses "Order and pay" twice. How many orders are there, and what makes sure of it?

One order. The checkout form carries one hidden request id per page (`newId()`), sent as `x-request-id`; Orders' `onceOnly` record makes a repeat with the same id wait (polling 100 ms, up to 100 times) and answer with the first order rather than make a second parcel (ticket SHP-20). Behind that, Basket's `POST /baskets/:id/ordered` removes the basket first, so a simultaneous second request gets an empty basket and takes nothing.

## 7. Can a colleague at the desk cancel an order for a customer? What can the colleague do?

No. The Desk has no page to cancel an order or change its address or mark it shipped. Orders lets a colleague see any order, but only the customer can cancel it or change its address: “The desk helps them on the phone, but does not do it for them.”

A colleague can:
- look up an order by number or email and see it with its returns;
- mark a returned parcel as arrived (“The parcel is here”);
- read the messages the shop wrote to a customer;
- count stock in the hall and save the count;
- sign in with the shared `DESK_CODE`.

The Desk only asks Orders, Catalogue and Accounts over HTTP and writes nothing itself.

## 8. The queue is away at the moment when an order is to be checked. What happens with this order?

While the queue is away, Orders’ round cannot deliver `order.to-check`. The round fails, Orders logs “the round of the worker failed”, and the next round runs 30 seconds later. Catalogue receives nothing, so no stock is taken and no `stock.answered` comes back; the order cannot be confirmed. The pages do not say that `order.to-check` is re-sent once the order is already `checking`—they only describe the next round. A failed send from a route gives 500 after its database write; for the worker they only say the round fails.

## 9. Which part works out the price of the delivery, when does it do so, and which part keeps it?

**Basket** works out the delivery price as part of pricing a basket: on every `GET /baskets/:id` and when Orders calls `POST /baskets/:id/ordered`. It prices anew using today’s prices and its delivery rules; Basket stores no price.

**Orders** keeps the resulting delivery amount in the order record (`delivery`, alongside goods, voucher and total). It asks Basket once, compares the total with what the customer saw, and only then takes the basket.

## 10. Somebody opens the address of an order that belongs to somebody else. Who decides what happens, and what do they see?

[Orders](/.nexgile/steering/design-orders-part-2.md) decides: `GET /orders/:id` is allowed only for the owner, or for a colleague with no `x-customer-id`. Another customer’s order is answered as `404 not_found`, “like one that does not exist” (SHP-29); the Shop just forwards the customer id and displays the refusal.

The person therefore sees the Shop’s GET error page “Not found” with status 404, not the order or any sign that it exists. A colleague can read any order but still cannot cancel or change it; those actions require the customer.

---

# Ten questions, and what the code says (written before the pages were made)
1. Catalogue, on `return.arrived`. Puts back every line's quantity, except: nothing at all when the return is damaged; never live plants (category plants); not a product it no longer knows. (stock-question.ts)
2. Waits up to the timeout, then the payment is saved `waiting`, asked again after 1, 5, 15 minutes with the SAME reference (so charged once). After the last: `refused`, "The card service did not answer", `payment.answered` paid=false; the order becomes `refused`, customer is written an email, can pay again within 24 h, three tries in all; then cancelled. (charge-order.ts, payment-answer.ts, worker.ts)
3. Cancel at `checking` sends no `stock.to-release`; when `stock.answered` comes with nothing missing for an order already cancelled, Orders sends `stock.to-release` and Catalogue puts them back. Something missing: Catalogue gave the others back itself. (cancel-order.ts, stock-answer.ts)
4. Accounts (messages): written into the table `messages`; nothing in the repository sends them (company mail program takes them out - not in the code).
5. Whole order is cancelled ("Sold out: ..."), the other pieces are given back by Catalogue at once (all or none), nothing is charged, the customer gets the email of the cancellation. (Handbook says the rest ships: a difference.)
6. One order. The hidden request id of the checkout page, `x-request-id`, `onceOnly` with table `requests`: the second waits for the first and gets its number. (Payment reference as a further guard is not needed.)
7. No: cancelling needs a customer id (ownOrder); the desk sends only x-colleague. A colleague can find/read orders with returns, mark a returned parcel as arrived, count the stock, read the messages/customer emails.
8. The order was moved to `checking` before the message is sent. The sending fails, the round ends with an error in the log; the next round looks only for `submitted`, so the order stays at `checking` for good; nothing is sent again. (customer can still cancel it.)
9. Basket works it out on every read (deliveryPrice); Orders keeps it, in the field `delivery` of the order (with goods, voucher, total) when the order is placed.
10. Orders decides (`orderFor`): it answers 404 "We do not know this order.", as if it did not exist; the shop shows the page "Not found".
