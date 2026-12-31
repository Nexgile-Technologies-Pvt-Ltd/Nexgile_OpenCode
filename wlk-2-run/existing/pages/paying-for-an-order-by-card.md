# Paying for an order by card

## Overview

A customer types the number, the last month and the code of a card at the checkout. The shop checks the card before Brackenpay, the company that charges cards, sees it, and keeps only a token and the last four digits. When the hall has confirmed that everything is in stock, the shop charges the card for the order. If Brackenpay does not answer, the shop asks again after 1, 5 and 15 minutes, always with the same reference for that try; after that the card counts as refused. When the card is paid the order becomes paid. If the order was cancelled before the charge succeeded, the money goes back to the card. Paying again after a refusal is on the page Paying again after a refused card.

## Words

- **Brackenpay**: the company that keeps the card number and charges the cards for the shop.
- **Card reference**: the record Payments keeps for a card: an id, the customer, a token from Brackenpay and the last four digits.
- **Silent**: Brackenpay did not answer within 10 seconds or answered with a status of 500 or above.
- **Try**: one attempt to charge the card; the first attempt is try 1. A try is asked again when Brackenpay was silent, without becoming a new try.
- **Payment**: the record of the payment of one order, with the order number as its id.
- **Tries left**: 3 minus the number of the try.

## Requirements

### REQ-ORDER-PAY-001: Give a card and keep it safely

**User Story:** As a customer, I want the shop to check my card before using it and keep only what it needs, so that a typing mistake is shown at once and my card number is not kept by the shop.

#### Acceptance Criteria

1. WHEN the customer types a card number THEN THE shop SHALL remove spaces and hyphens before checking it.
2. IF the card number, once whitespace and hyphens are left out, contains characters other than digits, is shorter than 13 or longer than 19 digits, or fails the last-digit check THEN THE shop SHALL refuse it with "This is not the number of a card. Please check it.".
3. IF the month and year of the card, once whitespace at the beginning and end is left out, are not written as MM/YY with a month from 01 to 12 THEN THE shop SHALL refuse the card with "Please enter the month and the year on the card, such as 08/29.".
4. IF the first day of the month after the typed month and year at 00:00 UTC is not after now THEN THE shop SHALL refuse the card with "This card has ended.".
5. IF the code on the card, once whitespace at the beginning and end is left out, is not three or four digits THEN THE shop SHALL refuse it with "The code on the card has three or four digits.".
6. WHEN the card passes the checks THEN THE payment service SHALL send the number, the expiry and the code to Brackenpay and SHALL store the returned token and last four digits with a card reference and the customer reference; it SHALL not store the card number.
7. IF Brackenpay answers a request to store a card with a status below 500 that is not ok THEN THE shop SHALL refuse the card with "This is not the number of a card. Please check it.".
8. IF Brackenpay does not answer within 10 seconds or answers with a status of 500 or above WHEN a card is stored THEN THE payment service SHALL answer status 500 with the message "Something went wrong on our side. Please try again." and SHALL store no card.
9. IF a card is sent without a customer reference THEN THE payment service SHALL answer 404 "We do not know this page.".
10. WHEN the card is stored THEN THE payment service SHALL answer with the card reference and the last four digits.

### REQ-ORDER-PAY-002: Charge the card when the order is confirmed

**User Story:** As a customer, I want my card charged once the shop has confirmed that it has my goods, so that I pay for an order that goes ahead and only once.

#### Acceptance Criteria

1. WHEN the hall has confirmed that everything is in stock for an order that is still checking, THEN THE shop SHALL charge the card referenced by the order for the total of the order, unless a payment for the order already exists and is not waiting: then it charges nothing. IF the order was already cancelled and everything is in stock, THEN THE shop SHALL release its stock and charge nothing.
2. WHEN the payment service receives the message order.confirmed and has no payment for the order THEN it SHALL create a payment with 1 try, the total and the card reference of the message, the customer of the card or blank if the card is not found, and nothing refunded, and charge it at once: the result of that charge sets its status, reason, next-ask time and ask-again rounds.
3. WHEN the payment service receives order.confirmed and the payment exists with status waiting THEN it SHALL charge again with the same try number.
4. WHEN the payment exists with a status other than waiting (paid, refused or closed) THEN THE payment service SHALL ignore a repeated order.confirmed and SHALL start no charge.
5. WHEN the payment service charges a try THEN it SHALL send Brackenpay the reference <order number>/<try number>, the token of the card and the total; Brackenpay charges the same reference only once.
6. WHEN Brackenpay answers that the card is paid THEN THE payment SHALL become paid with reason null, next ask null and ask-again rounds 0, and the payment service SHALL send payment.answered with paid true, reason null and tries left 3 minus tries.
7. WHEN Brackenpay answers that the card is refused THEN THE payment SHALL become refused with the reason Brackenpay gave, have no next-ask time and 0 ask-again rounds, and the payment service SHALL send payment.answered with paid false, that reason and tries left 3 minus tries.
8. IF the card reference of a payment is not found THEN THE payment service SHALL mark the payment refused with "We do not know this card any more", clear any next-ask time, reset the ask-again rounds to 0, and answer that the charge was refused, with 3 minus the payment's tries left.
9. WHEN the order service receives payment.answered with paid true for an order in status confirmed or refused THEN THE order SHALL become paid, SHALL clear its waiting time and SHALL add the new status to its history.
10. WHEN the order becomes paid THEN THE order service SHALL send order.paid with the order number, email and lines.
11. IF payment.answered with paid true arrives for an order that is cancelled THEN THE order SHALL stay cancelled and the order service SHALL send payment.to-return.
12. WHEN the payment service receives payment.to-return THEN it SHALL refund the total of the payment to the card with reference <order number>/cancelled and record the refunded amount as the total, unless there is no payment for the order, there is no card for the payment, or the payment already has a refunded amount above 0.
13. IF payment.answered with paid false arrives for an order that is neither confirmed nor refused THEN THE order SHALL stay as it is and no refusal step SHALL run.

### REQ-ORDER-PAY-003: When Brackenpay does not answer

**User Story:** As a customer, I want the shop to try again quietly when the card company is silent, so that my order is not lost because of a silence and I am not charged twice.

#### Acceptance Criteria

1. WHEN Brackenpay does not answer within 10 seconds or answers with a status of 500 or above THEN THE payment service SHALL treat the answer as no answer.
2. WHEN the first charge try gets no answer THEN THE payment SHALL stay waiting and SHALL set the next ask to 1 minute after now, with 1 ask-again round counted.
3. WHEN the retry after 1 minute gets no answer THEN THE payment SHALL stay waiting and SHALL set the next ask to 5 minutes after now, with 2 ask-again rounds counted.
4. WHEN the retry after 5 minutes gets no answer THEN THE payment SHALL stay waiting and SHALL set the next ask to 15 minutes after now, with 3 ask-again rounds counted.
5. WHEN the retry after 15 minutes gets no answer THEN THE payment SHALL count as refused with reason "The card service did not answer" and SHALL send payment.answered with paid false, that reason and tries left 3 minus tries.
6. WHEN the next ask time of a waiting payment is at or before now THEN THE payment service SHALL ask Brackenpay again in its loop that runs every 15 seconds.
7. WHEN a retry is made THEN THE payment SHALL keep the try number and SHALL send Brackenpay the same reference <order number>/<try number> as before.
8. WHEN Brackenpay answers paid or refused after one or more silences THEN THE payment SHALL record paid or refused, SHALL clear the next ask, SHALL set the ask-again rounds to 0 and SHALL send payment.answered.
9. IF Brackenpay answers a charge with a status below 500 that is not ok THEN THE payment SHALL count as refused at once with the reason Brackenpay gave and no retry SHALL be scheduled.
10. IF the ask-again loop fails with an error THEN THE payment service SHALL write "asking Brackenpay again failed" to the error output and SHALL go on with its next round.

## Rules

- REQ-ORDER-PAY-004: The payment service answers GET /payments/:orderId with the status, the reason, the tries left (3 minus tries) and the refunded amount only to the customer of the payment; when the payment does not exist or belongs to another customer it answers 404 "We do not know this payment.".
- REQ-ORDER-PAY-005: When a message order.cancelled arrives, the payment service changes a payment in status refused to status closed, and other statuses stay as they are.
- REQ-ORDER-PAY-006: A payment has the status waiting, paid, refused or closed; closed means the order was cancelled before it was paid.
- REQ-ORDER-PAY-007: The payment service reads the address and key of Brackenpay from the settings BRACKENPAY_URL and BRACKENPAY_KEY and sends the key as "Bearer" in the Authorization header.

## Not part of this

- Paying again after a refused card, the three tries and the 24-hour wait are on Paying again after a refused card.
- The email to the customer when a card is refused is on [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).
- Money back for returned goods is on [Getting a refund](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/getting-a-refund) and [Sending goods back](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/sending-goods-back); the refund in this feature is only for an order cancelled before the charge succeeded.
- Telling growers about a paid order is on [Telling growers about plant sales](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/telling-growers-about-plant-sales).
- The checkout page that collects the card is on the page Placing and paying for orders; the form for paying again is on the page Paying again after a refused card.
- Paying by invoice has its own page and no code.