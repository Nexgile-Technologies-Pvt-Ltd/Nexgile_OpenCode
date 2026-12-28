# Design Document

## Placing an order

The stock is reserved before the payment is taken, so that nobody pays for an item that is gone. After the payment, the
shopper gets a confirmation by email ([place-order.ts](/src/checkout/place-order.ts)).

## Shipping

An order of 50 euros or more ships for free ([shipping.ts](/src/checkout/shipping.ts)). Every other order pays 4.90 euros.

## Payment

The payment provider is asked up to 3 times before an order fails ([pay.ts](/src/checkout/pay.ts)). A payment link is good for
24 hours ([payment-link.ts](/src/checkout/payment-link.ts)).

## States of an order

An order is `new`, then `paid`, then `sent` ([state.ts](/src/orders/state.ts)).

## Refunds

Only a manager can refund an order ([refund.ts](/src/orders/refund.ts)).
