# Getting a refund

## Overview

Once a returned parcel reaches the hall a colleague marks it here ([Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk)) and the shop sends the return's stored amount back to the card that paid. The amount is worked out when the customer announces the return and stays fixed on the return (REQ-RET-003 of [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds)): it is the returned goods at the price paid, less their share of the order's voucher, and it does not include the delivery. The Payments service also refunds in full an order that was cancelled after its card was charged. The return's statuses stand on [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds); the email that says the refund is on its way on [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders); what happens to the pieces on [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).

## Words

- **Refund amount**: the amount stored on a return when the customer announced it, in whole cents: the returned lines at their prices, less their share of the order's voucher, rounded down, without the delivery.
- **Card that paid**: the card stored with the order's payment (`payment.cardId`, then the card's token), which is the card last used to pay the order.
- **Payment**: the stored record of the charge of one order with its total, card, status and refunded total. In the code: `Payment`.
- **Refunded total**: the sum of the amounts refunded for an order, stored on the payment in `refunded`.
- **Brackenpay**: the company that charges and refunds the cards.
- **Queue**: the message queue between the services; a message stays until it is worked on, and a failed message is tried again.
- **Cancelled-order refund**: the full payment total returned to the card when a card charge finishes paid for an order that is cancelled.

## Requirements

### REQ-RET-REFD-001: Work out the refund amount of a return

**User Story:** As a customer, I want the amount of my return to be the price I paid for the returned goods, less their share of the voucher, without the delivery, so that the shop and I agree on what comes back.

#### Acceptance Criteria

1. WHEN a return is announced THEN THE Orders service SHALL store its amount, in whole cents, as the sum of each returned line's price times its quantity when the order has no voucher or its goods are zero; when the order has a voucher and its goods are not zero, as that sum times the difference between the order's goods and the voucher's worth, divided by the order's goods, rounded down.
2. WHEN the order had no voucher THEN THE Orders service SHALL set the return's amount to the returned goods' value.
3. WHEN the ordered goods are 0 THEN THE Orders service SHALL set the return's amount to the returned goods' value.
4. WHEN the order had a voucher THEN THE Orders service SHALL set the return's amount to the returned goods' value multiplied by the ordered goods minus the voucher's worth, divided by the ordered goods, rounded down to a whole cent.
5. WHEN the calculation leaves a fraction of a cent THEN THE Orders service SHALL round the amount down to the next whole cent.
6. WHEN the voucher's worth equals the ordered goods THEN THE Orders service SHALL set the return's amount to 0.
7. THE return's amount SHALL NOT include any delivery charge.
8. WHEN the parcel of a return arrives THEN THE Payments service SHALL use the amount stored on the return and SHALL NOT work it out again.

### REQ-RET-REFD-002: Refund the amount to the card that paid when the parcel arrives

**User Story:** As a customer, I want the amount of my return sent back to the card that paid once the parcel is in the hall, so that I get my money.

#### Acceptance Criteria

1. WHEN the Payments service receives the event return.arrived THEN THE Payments service SHALL look up the payment of the order and the card stored with that payment.
2. WHEN the payment and the card are found THEN THE Payments service SHALL ask Brackenpay to refund the return's stored amount to the card's token with the return number as reference.
3. WHEN Brackenpay accepts the refund THEN THE Payments service SHALL add the refunded amount to the payment's refunded total.
4. WHEN the payment's refunded total is updated THEN THE Payments service SHALL send the event return.refunded with the return number, order number, amount and email.
5. WHEN the Orders service receives the event return.refunded THEN THE Orders service SHALL set the return's status to refunded.
6. WHEN the customer paid again with another card before the refund THEN THE refund SHALL go to the card stored on the payment at the time of the refund.
7. WHEN two returns of the same order are refunded THEN THE payment's refunded total SHALL hold the sum of both amounts.
8. IF the payment or the card of the order is not found THEN THE Payments service SHALL fail the handling, send no refund and send no return.refunded event, and THE queue SHALL try the event again.
9. IF Brackenpay does not answer within 10 seconds THEN THE Payments service SHALL fail the handling and THE queue SHALL try the event again after 1 second, doubling the wait up to 60 seconds.
10. IF Brackenpay refuses the refund THEN THE Payments service SHALL fail with the message "Brackenpay refused the refund <return number>" and THE queue SHALL try the event again.
11. WHEN the Payments service sends a refund for a return to Brackenpay THEN THE reference SHALL be the return's number, also when the same return is refunded again.
12. WHEN the same event return.arrived is handled a second time THEN THE Payments service SHALL add the return's amount to the payment's refunded total again.

### REQ-RET-REFD-003: Refund in full an order cancelled after its card was charged

**User Story:** As a customer whose order was cancelled while my card was being charged, I want the whole charge sent back to my card, so that I do not pay for an order the shop will not send.

#### Acceptance Criteria

1. WHEN the event payment.answered says the card was paid and the order's status is cancelled THEN THE Orders service SHALL send the event payment.to-return with the order number.
2. WHEN the event payment.answered says the card was not paid for a cancelled order THEN THE Orders service SHALL send no payment.to-return event.
3. WHEN the Payments service receives the event payment.to-return THEN THE Payments service SHALL look up the payment of the order and the card stored with that payment.
4. WHEN the payment exists, the card exists and the payment's refunded total is 0 THEN THE Payments service SHALL ask Brackenpay to refund the whole payment total to the card's token with reference "<order number>/cancelled".
5. WHEN the whole total is refunded THEN THE Payments service SHALL set the payment's refunded total to the payment's total.
6. IF the payment or the card is missing or the payment's refunded total is above 0 THEN THE Payments service SHALL change nothing and send no refund.
7. WHEN the event payment.to-return is received a second time for a refunded payment THEN THE Payments service SHALL send no second refund.
8. WHEN the whole total of a cancelled order is refunded THEN THE shop SHALL send no email about that refund.

## Rules

- REQ-RET-REFD-004: THE Payments service SHALL send a refund with the card's token; the card number is not kept by the shop and is not sent in a refund.
- REQ-RET-REFD-005: THE amount of a cancelled-order refund SHALL be the payment's total as charged, which is the whole total of the order.

## Not part of this

- The return form, the return number, its amount field and its statuses: [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds).
- The deadlines and piece limits of a return: [Sending goods back](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/sending-goods-back) and [Reporting damaged goods](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reporting-damaged-goods).
- The desk page and the press **The parcel is here**: [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk).
- The email that tells the customer the amount: [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).
- Putting saleable returned goods back on the shelf: [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).
- Closing the payment of a cancelled refused order so that it cannot be paid again: [Paying again after a refused card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-again-after-a-refused-card).
- The five working days the customer's bank needs until the money can be seen: the refunds handbook says so and no code shows or sends that waiting time.