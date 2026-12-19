---
inclusion: manual
kind: system-design
scope: service
---
# Seller payouts

Seller payouts pays each seller once a week for what they sold, less the market's fee.

## How a payout is made

Every Monday, the payout job adds up the charges [#PaymentService](http://localhost:5180/o/acme-dev/specs/MKT/design/components/PaymentService) made for each seller's orders of the week, all in euro cents as `charge(orderId, amountCents)` takes them.
The job keeps 10% of the sum as the market's fee and sends the rest to the seller's bank account.

## Refunds after a payout

A refund made with `refund(chargeId)` after the week's payout is taken from the seller's next payout.
