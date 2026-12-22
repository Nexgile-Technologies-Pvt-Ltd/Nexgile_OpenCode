# Error catalogue of the payment service

## ERR-4711

The card was declined by the bank that issued it. Ask the buyer to use another card. Trying again with the same card within an hour is blocked.

## ERR-4712

The security code on the back of the card is wrong. After three attempts the card is locked in our shop for 24 hours.

## ERR-5003

The bank did not answer within 20 seconds. The payment is in an unknown state: look it up with the reconciliation tool before you charge again.

## ERR-5120

The currency of the order is not offered by the merchant account. Finance has to open an account for it first.

## ERR-6200

The amount is above the limit of a single payment, which is 10,000 EUR. Split the order or ask for a bank transfer.

## ERR-7001

The signature of the callback does not match. The secret was changed on one side only. Do not switch the check off.
