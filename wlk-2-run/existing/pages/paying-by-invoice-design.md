---
inclusion: manual
kind: system-design
scope: feature
feature: paying-by-invoice
---

# Paying by invoice design

## Overview

This is the design of the feature Paying by invoice. No code in the repository implements paying by invoice. The handbook (9. Paying › By invoice) promises that business customers choose **Pay by invoice** at the checkout, enter the number of their company, receive the invoice by email and pay within 14 days; that promise is recorded as a promise with no code. This design records where the code has no such part.

## Architecture

No part of the shop handles an invoice or a choice of payment kind. The checkout page shows the address fields, the card fields and the button "Order and pay" and no other way to pay #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L14-L24]]. The payment service offers only routes for cards, payments and paying again #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/routes.ts#L15-L33]], and its only company it calls is Brackenpay #[[file:quillfern-dev18-jdkql/quillfern-shop//services/payments/src/brackenpay.ts#L11-L16]]. The account record has an email, a name, a password hash and an address, and no company number #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L3-L12]].

## Components and Interfaces

None. The checkout page calls Payments only with `POST /cards` and Orders with `POST /orders` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L32-L33]], as the design of Placing and paying for orders describes.

## Data Models

The order record has a `cardId` and no field for an invoice, a company number, a due date or a payment term #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L21-L41]]. The texts of the shop hold messages about an order placed, cancelled, refused, shipped and refunded, a password link and a grower warning, and no invoice #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/texts.ts#L9-L21]]. The tables `orders`, `invoices` or a payment term do not exist in the schema; the tables are those in #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L1-L17]].

## Error Handling

None: no code accepts or refuses paying by invoice.

## Testing Strategy

No test covers an invoice or a company number; the payment tests cover cards only #[[file:quillfern-dev18-jdkql/quillfern-shop//test/payment.test.ts#L64-L70]].