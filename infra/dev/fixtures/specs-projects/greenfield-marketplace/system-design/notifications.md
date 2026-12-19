---
inclusion: manual
kind: system-design
scope: service
---
# Notifications

Notifications sends every email buyers and sellers get from the market, through the mail provider.

## Components

```component
name: NotificationService
responsibility: Sends the market's emails to buyers and sellers
interfaces:
  - sendReceipt(orderId, email)
  - sendPayoutNotice(sellerId, payoutId)
owner: Messaging team
```

## Public interface

- `sendReceipt(orderId, email)` emails the buyer the order's receipt.
- `sendPayoutNotice(sellerId, payoutId)` emails a seller that a payout was sent.

## Delivery

An email that bounces is tried again twice, an hour apart.
