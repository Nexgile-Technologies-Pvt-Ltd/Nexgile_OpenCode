---
inclusion: manual
kind: system-design
scope: feature
feature: ordering-as-a-gift
---

# Ordering as a gift design

## Overview

This is the design of the feature Ordering as a gift. No code in the repository implements gift orders. The handbook (17. What customers ask) promises that a customer enters the address of the other person at the checkout and that the parcel holds no price; that promise is recorded as a promise with no code. This design records where the code has no such part.

## Architecture

No part of the shop handles a gift order. The checkout page has one address block and one card block #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L10-L24]]. Orders stores an order with one address #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L21-L41]], and `placeOrder` copies that one address from the order request #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/place-order.ts#L30-L44]].

## Components and Interfaces

None. The checkout page calls Payments `POST /cards` and Orders `POST /orders` only, as the design of Placing and paying for orders describes #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/checkout.ts#L32-L33]].

## Data Models

The order record has one `address` and no field for another recipient, a second address, a gift note or hiding the price #[[file:quillfern-dev18-jdkql/quillfern-shop//services/orders/src/order.ts#L21-L41]]. The order page shows every line with its price and the sums #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/order.ts#L38-L44]].

## Error Handling

None: no code accepts or refuses a gift order.

## Testing Strategy

No test covers a gift order; the tests place orders with one address #[[file:quillfern-dev18-jdkql/quillfern-shop//test/order.test.ts#L4-L17]] and check the address rules #[[file:quillfern-dev18-jdkql/quillfern-shop//test/address.test.ts#L7-L13]].