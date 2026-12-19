---
inclusion: manual
kind: system-design
scope: service
---
# Notifications

Notifications sends the emails buyers and sellers get from the market.

## Components

```component
name: NotificationService
responsibility: Sends the market's emails to buyers and sellers
interfaces:
  - sendReceipt(orderId, email)
  - sendPayoutNotice(sellerId, payoutId)
owner: Growth team
```

## Public interface

- `sendReceipt(orderId, email)` emails the buyer the order's receipt.
- `sendPayoutNotice(sellerId, payoutId)` emails a seller that a payout was sent.

## Delivery

An email that bounces is tried again twice, an hour apart.
