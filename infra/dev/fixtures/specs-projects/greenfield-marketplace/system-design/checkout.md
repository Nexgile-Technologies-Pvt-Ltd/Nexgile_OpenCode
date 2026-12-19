---
inclusion: manual
kind: system-design
scope: service
---
# Checkout

Checkout turns a buyer's cart into an order and takes the payment for it.

## Components

```component
name: CheckoutService
responsibility: Turns a cart into an order and takes its payment
interfaces:
  - POST /orders
depends_on: [PaymentService, NotificationService]
owner: Shop team
```

## Placing an order

1. The buyer presses Pay; CheckoutService creates the order with the cart's total in euro cents.
2. CheckoutService calls `charge(orderId, amountCents)` with the order's id and that total.
3. When the charge succeeds, the order is Paid and CheckoutService calls `sendReceipt(orderId, email)`.
4. When the charge is declined, the order stays Unpaid and the buyer sees "Your card was declined."

## Carts

A cart keeps its items for 30 days; prices are fixed when an item is added.
