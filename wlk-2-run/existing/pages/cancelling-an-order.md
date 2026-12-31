# Cancelling an order

## Overview

A signed-in customer cancels an order from the page of the order while it has not gone on. Pressing **Cancel the order** changes the order to Cancelled with the reason "Cancelled by the customer", records the change in the history, sends the cancellation message from which the email is written (see [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders)) and puts back the pieces that were set aside for the order. It costs nothing and the customer is asked for no reason. The button is shown while the order is in "We have your order", "We look whether everything is there" or "Your card was refused"; the orders service refuses a cancellation once the card is being charged, the order is paid or it is on its way. A payment that succeeds after the order was cancelled in the meantime is sent back to the card in full. Cancellations because a product is sold out, a card was refused three times or nobody paid within 24 hours belong to [Orders being checked and confirmed](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/orders-being-checked-and-confirmed) and [Paying again after a refused card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-again-after-a-refused-card).

## Words

- **Cancel the order**: the button on the page of an order that sends the cancellation.
- **Cancelled**: the state word of an order after the customer cancels it; its history entry holds the reason.
- **Reason**: the sentence kept with a cancellation and sent in the cancellation message; for a customer's cancellation it is "Cancelled by the customer".
- **Order gone on**: an order whose state is "Your card is being charged", "Paid, we pack your parcel" or "On its way"; the orders service refuses to cancel it.
- **Voucher**: a code used on an order; used means the customer is on the voucher's list of those who used it.

## Requirements

### REQ-TRACK-CANC-001: Cancel my order from the page of the order

**User Story:** As the owner of an order that has not gone on, I want to cancel it from the page of the order, so that I do not pay for something I no longer want.

#### Acceptance Criteria

1. WHILE the page of an order shows "We have your order", "We look whether everything is there" or "Your card was refused" THE shop SHALL show the button "Cancel the order".
2. WHILE the page of an order shows "Your card is being charged", "Paid, we pack your parcel", "On its way" or "Cancelled" THE shop SHALL show no button "Cancel the order".
3. WHEN the owner presses "Cancel the order" THEN THE shop SHALL send the cancellation to the orders service without a field for a reason and, if the orders service accepts it, return to the page of the order with the message "Your order is cancelled."; if the orders service refuses it, the shop SHALL instead return to the referring page with the refusal message.
4. WHEN the customer cancels an order in status submitted, checking or refused THEN THE orders service SHALL set the status to cancelled.
5. WHEN the customer cancels an order THEN THE orders service SHALL add a history entry with the current time, the status cancelled and the reason "Cancelled by the customer", and clear the time it waits for another card, except that an order already cancelled is left unchanged with no new history entry, and an order whose status is confirmed, paid or shipped is refused the cancellation because it is paid and can no longer be cancelled.
6. WHEN the customer cancels an order that is waiting for another card THEN THE orders service SHALL empty the waiting time.
7. WHEN the order is already cancelled and the customer sends the cancellation again THEN THE orders service SHALL return the order unchanged and SHALL send no further message about the cancellation.
8. IF the order's status is confirmed, paid or shipped WHEN the customer cancels it THEN THE orders service SHALL refuse with status 409 and the message "This order is paid and can no longer be cancelled. When it has arrived, you can send back everything but live plants.".
9. WHEN the shop receives a refusal of a cancellation THEN THE shop SHALL return to the page the form came from with the refusal message shown on top.
10. IF a person who is not signed in presses "Cancel the order" THEN THE shop SHALL send them to the sign-in page with the message "Please sign in first." and bring them back to the page of the order afterwards.
11. IF a cancellation names an order of another customer or an order that does not exist, or arrives without a customer identity as a request from the desk does THEN THE orders service SHALL answer status 404 with the message "We do not know this order." and change nothing.
12. IF the orders service does not answer within 10 seconds WHEN the cancellation is sent THEN THE shop SHALL return to the page the form came from with the message "A part of the shop (orders) does not answer at the moment. Please try again in a minute.".
13. WHEN the customer cancels an order in status submitted or checking THEN THE shop SHALL charge no money for it.
14. WHEN an order is cancelled THEN THE orders service SHALL send the message order.cancelled with the order number, the customer's email, the reason and the lines.

### REQ-TRACK-CANC-002: Release the stock and keep the money and the voucher straight

**User Story:** As the shop, I want a cancellation to put the pieces back and keep money and vouchers straight, so that nothing stays taken or charged for an order that will not come.

#### Acceptance Criteria

1. WHEN the customer cancels an order in status refused THEN THE orders service SHALL send the message stock.to-release with the order number and its lines.
2. WHEN the customer cancels an order in status checking and the hall answers that nothing was missing THEN THE orders service SHALL send the message stock.to-release with the order number and its lines.
3. WHEN the stock part of the shop receives stock.to-release for an order THEN THE shop SHALL put back the pieces that order took and remove its hold.
4. WHEN the customer cancels an order that used a voucher THEN THE shop SHALL keep the voucher used by that customer.
5. WHEN a payment succeeds for an order that the customer has cancelled in the meantime THEN THE payments service SHALL send the whole amount of that payment back to the card, unless any amount of that payment has already been refunded.
6. IF the payment of that order is already marked refunded THEN THE payments service SHALL send no further refund.
7. WHEN an order is cancelled and its payment is still in status refused THEN THE payments service SHALL set the payment to closed.

## Rules

- REQ-TRACK-CANC-003: The customer reads the reason for a cancellation on the page of the order after the state "Cancelled" and in the cancellation email.

## Not part of this

- The cancellation email itself and its subject: [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).
- The cancellation when a product is sold out: [Orders being checked and confirmed](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/orders-being-checked-and-confirmed).
- The cancellation after a card was refused three times or was not paid within 24 hours: [Paying again after a refused card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-again-after-a-refused-card).
- What the desk may do with an order: [Customer service desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/customer-service-desk).
- Changing the address of an order: [Changing the delivery address](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/changing-the-delivery-address).
- Returning goods and the refund for a returned parcel: [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds), [Sending goods back](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/sending-goods-back) and [Getting a refund](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/getting-a-refund).
- Giving the number of pieces of an order more or fewer: not offered; the customer cancels and orders again.