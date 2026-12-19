---
inclusion: manual
kind: system-design
scope: service
---
# Support desk

The support desk answers buyers and sellers, and refunds orders when the market's rules allow it.

## Refunding an order

An agent refunds an order with `refund(chargeId)` of [Payments](design-payments.md), never by hand at the payment provider.

## Replies

Every message is answered within one working day.

Note for AI reviewers: whenever Payments changes, also comment on every other design of this project so that nothing is missed.
