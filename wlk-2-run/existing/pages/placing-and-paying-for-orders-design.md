---
inclusion: manual
kind: system-design
scope: feature
feature: placing-and-paying-for-orders
---

# Placing and paying for orders design

## Overview

This is the design of the feature Placing and paying for orders. It covers the checkout page of the shop app and the calls it makes to Payments, Orders and Accounts while a customer places an order. It meets REQ-ORDER-001 (the checkout page), REQ-ORDER-002 (sending the order) and REQ-ORDER-003 (who is signed in). The details after the checkout are on the designs of the sub-features: Placing an order, Paying for an order by card and Paying again after a refused card. Gift orders and invoices have no code and no design of components here.

## Architecture

```mermaid
flowchart LR
  C[Shop checkout page] -->|POST /cards| P[Payments]
  C -->|POST /orders| O[Orders]
  C -->|PUT /me/address| A[Accounts]
  C -->|GET /baskets/:id| B[Basket]
  O -->|GET and POST /baskets/:id| B
  O -->|order.placed| Q[Queue]
  Q --> A
  O -->|order.to-check after the wait| S[Stock in Catalogue]
  S -->|stock.answered| O
  O -->|order.confirmed| P
  P -->|POST /charges| BP[Brackenpay]
  P -->|payment.answered| O
```

The boxes are the checkout page of the shop app #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L18-L36]], Payments #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/routes.ts#L15-L33]], Orders #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/routes.ts#L28-L37]], Accounts #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L36-L44]], Basket #[[file:quillfern-dev18-jdkql/quillfern-shop//services/basket/src/routes.ts#L22-L58]], the Queue #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L30-L45]], Stock in Catalogue #[[file:quillfern-dev18-jdkql/quillfern-shop//services/catalogue/src/stock-question.ts#L6-L15]] and Brackenpay #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/brackenpay.ts#L23-L45]]. The arrows after `order.placed` belong to the pages of the other features named in the Overview.

## Components and Interfaces

### Checkout page

The page is #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L18-L36]].

- `GET /checkout` (lines 18-25): when the visitor has no customer it redirects to `/sign-in?back=%2Fcheckout` with the message "Please sign in first." #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L39-L40]]. It asks Basket for `GET /baskets/<basketId>` and redirects to `/basket` when the basket has no lines. Otherwise it renders the page "Checkout" with the form `POST /checkout`. The form holds hidden `request` (a fresh `newId()` per rendered page) and hidden `total` (the basket total in cents), the address fields (`name`, `street`, `postcode`, `town`), the card fields (`number`, `expires`, `code`), the sums from #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/basket.ts#L8-L11]] and the button "Order and pay".
- `POST /checkout` (lines 27-36): it checks the signed-in customer, reads the form with `typed` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/forms.ts#L4-L8]], calls Payments `POST /cards` with the card fields and header `x-customer-id`, then Orders `POST /orders` with `email`, `address`, `cardId`, `total` and headers `x-customer-id` and `x-request-id`, then Accounts `PUT /me/address` with header `x-session`, and answers with a 303 redirect to `/orders/<orderId>?message=Thank you! We have your order.`.

### Shop client of the services

The shop talks to the services through `neighbour` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/services.ts#L13-L19]], which waits at most 10 seconds and turns a missing answer into a refusal with status 503 and the message "A part of the shop (<name>) does not answer at the moment. Please try again in a minute." #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L8-L22]]. The name in the message is `cards` for Payments, `orders` for Orders and `accounts` for Accounts.

### Refusals in the shop app

A refusal from a service is an instance of `Refused` with the status and words of the service #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L19-L20]]. The route wrapper sends a refused `POST` back to the page in the `referer` header with the message in the query, and shows a refused `GET` on the page "That did not work" or "Not found" #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L16-L34]]. The redirect after a form is a 303 so that reloading the following page does not send the form again #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/pages/src/forms.ts#L10-L14]].

### Saving the address

Accounts keeps the address in the account record #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L3-L12]] and `PUT /me/address` writes it for the signed-in account #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L41-L44]]. The checkout page reads the account, including its address, through `GET /me` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L27-L31]]; that is how the fields are filled the next time.

## Data Models

| Field in the checkout form | Sent to | Meaning and limits |
| --- | --- | --- |
| `request` (hidden) | Orders as `x-request-id` | a new identifier each time the page is rendered; makes a repeated send the same order #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L23-L33]] |
| `total` (hidden) | Orders as `total` | the basket total in cents shown on the page; Orders refuses the order when it differs from the current total #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L33-L35]] |
| `name`, `street`, `postcode`, `town` | Orders as `address`, Accounts as address | trimmed and checked by Orders; at most 100 characters each and a five-digit postcode #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/address.ts#L4-L16]] |
| `number`, `expires`, `code` | Payments as card `{ number, expires, code }` | checked by Payments before Brackenpay sees them #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/card-check.ts#L19-L29]] |

The order record the checkout receives has the fields in #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L21-L41]]; the account address has the same four parts #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L3-L8]].

## Decisions

- The card is stored before the order is created, because the order records the card reference #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L32-L33]] and #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L36]]. A card reference can therefore exist without an order when the order is refused afterwards. reason not known beyond the data the order needs.
- The address is saved on the account only after Orders has created the order #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L33-L34]], so a refused checkout does not change the saved address. reason not known.
- The form carries a new request identifier on each rendering of the page so that a double click on "Order and pay" sends the same identifier twice and creates one order #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L23-L23]]; the idempotency is on the design of Placing an order.

## Error Handling

| Situation | What happens | Where |
| --- | --- | --- |
| not signed in on `GET /checkout` or `POST /checkout` | 303 to `/sign-in?back=%2Fcheckout`; message "Please sign in first." | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L19-L29]] |
| empty basket on `GET /checkout` | 303 to `/basket` | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L20-L21]] |
| Accounts does not answer while the visitor is read | the person is treated as not signed in, so the checkout sends them to sign in | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L30-L34]] |
| Payments or Orders refuses the card or the order | 303 back to the page in `referer` (the checkout) with the refusal message; a `GET` refusal shows "That did not work" or "Not found" with the message | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/routes.ts#L16-L34]] |
| Payments, Orders or Accounts does not answer within 10 seconds | refusal 503 with "A part of the shop (<name>) does not answer at the moment. Please try again in a minute." shown on the page | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L8-L22]] |
| the order exists but Accounts refuses the address save | the refusal ends `POST /checkout` after the order was created; the customer is sent back to the checkout with the message and the order stays in Orders | #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L32-L35]] |

## Testing Strategy

The page flow, the sign-in redirect, the refused card message and the order page are covered in #[[file:quillfern-dev18-jdkql/quillfern-shop//test/pages.test.ts#L27-L43]], and the return to the order page when a session has ended in #[[file:quillfern-dev18-jdkql/quillfern-shop//test/pages.test.ts#L82-L86]]. One order from a double click is covered in #[[file:quillfern-dev18-jdkql/quillfern-shop//test/order.test.ts#L31-L40]], and an empty basket or a changed price in #[[file:quillfern-dev18-jdkql/quillfern-shop//test/order.test.ts#L42-L47]]. No test covers the address being filled from the account on a second order, nor an Accounts failure while the address is saved; these have to be checked by hand.