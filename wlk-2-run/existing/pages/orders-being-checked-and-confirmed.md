# Orders being checked and confirmed

## Overview

After the waiting time in which a customer can change their mind, the orders service moves an order on by itself. A round runs when the service starts and then every 30 seconds; it moves every order in the status submitted whose waiting time is over to the status checking and asks the hall whether everything is there. When the hall answers that every piece is there, the order becomes confirmed and the payment service is asked to charge the card. When the hall answers that a product is sold out, the order is cancelled with the reason "Sold out: ..." and the card is not charged. The same round ends a refused order that nobody paid within 24 hours, with the reason "It was not paid within 24 hours". The wait itself is set when the order is placed (see [Placing an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/placing-an-order)); taking pieces out of the hall is on [Preparing and packing an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/preparing-and-packing-an-order); paying on [Paying for an order by card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-for-an-order-by-card) and [Paying again after a refused card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-again-after-a-refused-card); the emails on [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).

## Words

- **Time to change one's mind**: the time until which the customer may still cancel an order; stored on the order as `graceUntil` and shown on the page of the order as "We have your order".
- **Checking**: the status of an order while the hall looks whether every piece is there; shown as "We look whether everything is there".
- **Confirmed**: the status of an order whose stock check found everything and whose card is being charged; shown as "Your card is being charged".
- **Refused**: the status of an order whose card was refused and for which the customer may pay again; shown as "Your card was refused".
- **Waiting time for another card**: the time until which a refused order waits for a payment; stored on the order as `waitsUntil`, 24 hours after the first refusal.
- **The hall**: the catalogue service and its stock records; the pieces in the hall are counted there.

## Requirements

### REQ-ORDER-AUTO-001: Start checking an order after the waiting time

**User Story:** As a customer who has placed an order, I want the shop to start checking my order by itself once my time to change my mind is over, so that my parcel goes on without my doing anything.

#### Acceptance Criteria

1. WHEN the orders service starts THEN THE shop SHALL run a round at once and then another round every 30 seconds for as long as the service runs.
2. WHEN a round runs and an order is in status submitted and the current time is at or after its time to change one's mind THEN THE shop SHALL change the order's status to checking.
3. WHEN the order is changed to checking THEN THE shop SHALL add to its history an entry with status checking, the current time and no reason.
4. WHEN the order is changed to checking THEN THE shop SHALL send the message order.to-check with the order number and the order's lines.
5. WHILE the current time is before the order's time to change one's mind THE shop SHALL leave the order in status submitted and send no message.
6. IF the order is no longer in status submitted when a round tries to change it THEN THE shop SHALL leave the order unchanged and send no order.to-check message.
7. WHEN a round finds no order in status submitted whose time to change one's mind is over THEN THE shop SHALL send no order.to-check message.
8. IF a round fails THEN THE shop SHALL write "the round of the worker failed" with the error to the error output and SHALL run the next round after 30 seconds.

### REQ-ORDER-AUTO-002: Confirm an order when the hall has everything

**User Story:** As a customer whose pieces are all in the hall, I want my order to be confirmed and my card charged, so that my parcel can be prepared.

#### Acceptance Criteria

1. WHEN the hall answers for an order in status checking that no product is missing THEN THE shop SHALL change the order's status to confirmed.
2. WHEN the order is changed to confirmed THEN THE shop SHALL add to its history an entry with status confirmed, the current time and no reason.
3. WHEN the order becomes confirmed THEN THE shop SHALL send the message order.confirmed with the order number, the order's total and its card reference, at that moment.
4. WHEN the hall answers with no missing product for an order whose status is confirmed already THEN THE shop SHALL leave its status and history unchanged and SHALL send order.confirmed again.
5. IF the order was cancelled when the hall answers that no product is missing THEN THE shop SHALL send the message stock.to-release for the order's lines.
6. IF the order's status is submitted, refused, paid or shipped when the hall answers THEN THE shop SHALL leave the order unchanged and SHALL send no message.
7. WHEN the hall answers for an order number that does not exist THEN THE shop SHALL change nothing and send no message.
8. WHEN the order becomes confirmed THEN THE shop SHALL store the status and the history entry before it sends order.confirmed.

### REQ-ORDER-AUTO-003: Cancel an order when something is sold out

**User Story:** As a customer whose order contains something sold out, I want the order to be cancelled with the reason, so that I know that the shop cannot send it and that I do not pay.

#### Acceptance Criteria

1. WHEN the hall answers for an order in status checking naming one or more missing products THEN THE shop SHALL change the order's status to cancelled.
2. WHEN the order is cancelled THEN THE shop SHALL add to its history an entry with status cancelled, the current time and the reason "Sold out: <names>".
3. WHEN the reason is written THEN THE names SHALL be the names of the order's lines whose product number is in the missing list, in the order of the lines, joined by ", ".
4. WHEN the order is cancelled because a product is sold out THEN THE shop SHALL send the message order.cancelled with the order number, the customer's email, the reason and the order's lines.
5. WHEN the order is cancelled because a product is sold out THEN THE shop SHALL send no order.confirmed message for it, so that the card is not charged.
6. IF the order was cancelled already when the hall answers with missing products THEN THE shop SHALL leave it cancelled and SHALL send no second order.cancelled message.
7. WHEN the hall answers with missing products for an order whose status is submitted, refused, paid or shipped THEN THE shop SHALL leave the order unchanged and send no message.
8. WHEN the hall's answer names a product number that is not among the order's lines THEN THE shop SHALL leave that number out of the reason's names.

### REQ-ORDER-AUTO-004: End an order that nobody paid within 24 hours

**User Story:** As a customer who could not pay within 24 hours, I want the order to end by itself, so that no pieces stay set aside for me and I am not asked for money again.

#### Acceptance Criteria

1. WHEN a round runs and an order is in status refused with a waiting time and the current time is at or after that waiting time THEN THE shop SHALL cancel the order with the reason "It was not paid within 24 hours".
2. WHEN the order is cancelled after the wait THEN THE shop SHALL change its status to cancelled and clear its waiting time.
3. WHEN the order is cancelled after the wait THEN THE shop SHALL add to its history an entry with status cancelled, the current time and the reason "It was not paid within 24 hours".
4. WHEN the order is cancelled after the wait THEN THE shop SHALL send the message order.cancelled with the order number, the customer's email, the reason and the order's lines.
5. WHEN the order is cancelled after the wait THEN THE shop SHALL send the message stock.to-release for the order's lines.
6. WHILE the current time is before the waiting time THE shop SHALL leave the order in status refused and send no message.
7. WHEN an order is in status refused without a waiting time THEN THE shop SHALL leave it as it is.
8. WHEN the customer pays before the waiting time is over THEN THE shop SHALL not cancel the order by the round, because the order is then in status paid.
9. WHEN a refused order's waiting time is set THEN it SHALL be 24 hours after the first refusal, and a later refusal SHALL keep that same waiting time.
10. WHEN the card is refused for the third time THEN THE shop SHALL cancel the order at once with the reason "The card was refused three times".
11. IF the order was cancelled already when the round tries to end it THEN THE shop SHALL keep it cancelled and SHALL send no second message.

## Rules

- REQ-ORDER-AUTO-005: Times written into the history are stored in UTC as ISO 8601 strings.
- REQ-ORDER-AUTO-006: In one round the worker looks at the orders in status submitted first and the orders in status refused after; it sends a message for an order only after the order's change is stored.

## Not part of this

- Placing an order, the order number, the address checks and the length of the time to change one's mind are on [Placing an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/placing-an-order).
- Taking pieces out of the hall and putting them back are on [Preparing and packing an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/preparing-and-packing-an-order) and [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).
- Charging the card, asking Brackenpay again and paying again after a refusal are on [Paying for an order by card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-for-an-order-by-card) and [Paying again after a refused card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-again-after-a-refused-card).
- The emails about an order are on [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).
- Cancelling an order by the customer, changing the delivery address and the page states are on [Cancelling an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/cancelling-an-order), [Changing the delivery address](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/changing-the-delivery-address) and [Viewing my orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/viewing-my-orders).
- Shipping is on [Shipping an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shipping-an-order).