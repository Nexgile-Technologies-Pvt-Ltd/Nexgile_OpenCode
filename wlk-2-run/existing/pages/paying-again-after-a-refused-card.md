# Paying again after a refused card

## Overview

When the card of an order is refused, the order stays open for another card. On the page of the order the customer sees "Your card was refused" and a "Pay again" form. The customer types a card; the shop keeps it and tries it, and shows the reason with the tries left or says that the order is cancelled. There are three tries in all, with the first one. After the third refusal, or when 24 hours after the first refusal have passed without a payment, the order is cancelled with a reason, its pieces go back to the stock and the payment is closed. The card checks and the charging itself are on the page Paying for an order by card.

## Words

- **Try**: one attempt to charge the card; the first charge counts as try 1.
- **Tries left**: 3 minus the number of the try.
- **Refused order**: an order whose card charge was refused; it can still be paid again.
- **First refusal**: the refusal that starts the 24-hour waiting time; later refusals do not move it.
- **Closed payment**: a payment with status closed, because the order was cancelled before it was paid.

## Requirements

### REQ-ORDER-PAY-AGAIN-001: Pay again from the order page

**User Story:** As a customer whose card was refused, I want to try another card from the page of my order, so that I do not have to fill my basket again.

#### Acceptance Criteria

1. WHEN the owner opens the page of an order in status refused THEN THE shop SHALL show the status "Your card was refused" and a "Pay again" form with the fields "Number of the card", "Ends in (MM/YY)" and "Code on the card", and the button "Pay again".
2. WHEN the order is in any other status THEN THE shop SHALL not show the "Pay again" form.
3. WHEN a person who is not signed in opens the page of an order or sends the "Pay again" form THEN THE shop SHALL send them to the sign-in page and bring them back to the page of the order.
4. WHEN the owner sends the "Pay again" form THEN THE shop SHALL store the typed card through the payment service, with the same card checks as at the checkout, and SHALL ask the payment service to pay the order again with the new card reference.
5. WHEN the payment service answers refused with tries left above 0 THEN THE shop SHALL show "Your card was refused: <reason>. Tries left: <tries left>.".
6. WHEN the payment service answers refused with tries left 0 THEN THE shop SHALL show "Your card was refused: <reason>. The order is cancelled.".
7. WHEN the payment service answers anything other than refused (such as waiting or paid) THEN THE shop SHALL show "Thank you! The payment is on its way.".
8. IF the owner sends a card that belongs to another customer THEN THE payment service SHALL answer 404 "We do not know this card.".
9. IF somebody other than the owner tries to pay the order again THEN THE payment service SHALL answer 404 "We do not know the order.".
10. IF there is no payment for the order THEN THE payment service SHALL answer 404 "We do not know the order.".
11. WHEN the payment of a cancelled order has status closed THEN THE payment service SHALL refuse paying again with status 409 and the message "This order was cancelled. Please place it again.".
12. WHEN the payment has status refused and has at least 3 tries used THEN THE payment service SHALL refuse paying again with status 409 and the message "We tried 3 times. This order cannot be paid any more; please place it again.".
13. WHEN the payment has a status other than refused (such as waiting or paid) THEN paying again SHALL change nothing and SHALL not charge the card.
14. WHEN a refused payment is tried again THEN THE payment SHALL take the new card reference, status waiting, one more try and reason null, and SHALL charge it.
15. WHEN two requests to pay the same order again arrive at the same moment THEN only one SHALL move the payment out of refused and charge the card, and the other SHALL answer with the payment it finds.

### REQ-ORDER-PAY-AGAIN-002: Keep the order for 24 hours and cancel it when it is not paid

**User Story:** As a customer whose card was refused, I want the shop to keep the order for a day while I try again and to tell me when it is cancelled, so that I know where I stand and my pieces are not held forever.

#### Acceptance Criteria

1. WHEN payment.answered with paid false arrives for an order in status confirmed or refused THEN THE order SHALL take status refused with the reason in its history and SHALL set its waiting time to 24 hours after now if it has none yet; IF no tries are left THEN THE order SHALL be cancelled with the reason "The card was refused three times" and no waiting time.
2. WHEN a later refusal arrives for an order that already has a waiting time THEN THE order SHALL keep the waiting time of the first refusal, unless no tries are left: then the order is cancelled and has no waiting time.
3. WHEN a refused order still has tries left THEN THE order service SHALL send order.refused with the order number, the email and the reason.
4. WHEN the third refusal arrives, with tries left 0 THEN THE order SHALL be cancelled with the reason "The card was refused three times".
5. WHEN the waiting time of a refused order, 24 hours after the first refusal, is at or before now THEN THE order service SHALL cancel it with the reason "It was not paid within 24 hours".
6. WHEN a refused order is cancelled THEN its pieces SHALL go back to the stock service and order.cancelled SHALL be sent with the order number, the email, the reason and the lines.
7. WHEN an order is cancelled THEN its payment, if still in status refused, SHALL become closed.
8. WHEN payment.answered with paid true arrives for a refused order THEN THE order SHALL become paid and SHALL clear its waiting time.
9. WHEN the waiting time has passed THEN THE order service SHALL cancel the refused order in its next round, which runs every 30 seconds.
10. WHILE an order is paid THE order service SHALL not cancel it for a missed waiting time, because the round looks only at orders with status refused.

## Rules

- REQ-ORDER-PAY-AGAIN-003: The payment routes for paying again require the header x-customer-id; without it they answer 404 "We do not know this page.".

## Not part of this

- The card checks, the charge itself and the retries when Brackenpay is silent are on Paying for an order by card.
- Cancelling an order from the page of the order is on [Cancelling an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/cancelling-an-order); changing the address on the same page is on [Changing the delivery address](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/changing-the-delivery-address); sending something back is on [Sending goods back](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/sending-goods-back).
- The refusal email and the cancellation email are on [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).
- The page of an order and the list of orders are on [Viewing my orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/viewing-my-orders) and [Following and changing orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/following-and-changing-orders).
- Paying by invoice and ordering as a gift have their own pages; no code does them today.