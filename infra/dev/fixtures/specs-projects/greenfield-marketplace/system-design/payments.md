---
inclusion: manual
kind: system-design
scope: service
---
# Payments

Payments charges buyers for their orders and refunds them, so that the market never holds money it cannot account for.

## Components

```component
name: PaymentService
responsibility: Charges a buyer's card for an order and refunds charges
interfaces:
  - charge(orderId, amount, currency)
  - refund(chargeId)
depends_on: [CardGateway]
owner: Payments team
```

## Public interface

- `charge(orderId, amount, currency)` charges the buyer's card once for the order: `amount` is in the smallest unit of `currency`, a three-letter ISO 4217 code such as `EUR` or `SEK`. It returns the charge, with its id.
- `refund(chargeId)` refunds a charge in full.

## Card gateway

The card gateway is the payment provider's API; PaymentService keeps no card numbers.

## Logs

Each charge writes one log line with the order's id, kept 90 days.
