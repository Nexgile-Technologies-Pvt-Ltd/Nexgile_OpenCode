# 12. Follow an order

**My orders** lists the orders of a customer, the newest first, ten on a page. The page of an order shows its state, what is in it, the address, and what happened when.

| State on the page | What it means |
| --- | --- |
| We have your order | the customer can still change their mind |
| We look whether everything is there | the hall is asked |
| Your card is being charged | Brackenpay is asked |
| Your card was refused | the customer can pay again (page 9) |
| Paid, we pack your parcel | |
| On its way | the parcel has left our hall; this stays the last state |
| Cancelled | with the reason |

Nobody sees the order of somebody else. Who types another number is told that we do not know this order.

## What we write to the customer

- By email, in English: when the order is there, when it is on its way, when it was cancelled, when a card was refused, and when money goes back.
- By text message: when the parcel is at the door, a text message goes to the phone of the customer, so that no plant stands in the sun.
