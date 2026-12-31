# Sending goods back

## Overview

A customer sends ordered pieces back within 30 days after the parcel was sent. On the page of the shipped order the customer enters how many pieces of each product come back and presses **Send back**; the shop gives a return number to write on the parcel. The pieces may come back in several parcels and never more than were ordered; a live plant is not taken back this way, only when it arrived damaged ([Reporting damaged goods](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reporting-damaged-goods)). The form, the customer's own order, the return number and the status of a return stand on [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds). When the parcel reaches the hall a colleague marks it here ([Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk)); saleable pieces go back to the stock ([Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall)) and the money goes back ([Getting a refund](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/getting-a-refund)).

## Words

- **Return window**: 30 days after the order's shipment time, counted to the moment of the announcement. In the code: `RETURN_DAYS = 30`.
- **Order shipped time**: the stored time at which the order was marked shipped (`shippedAt`), from which the 30 days are counted.
- **Remaining pieces**: the ordered quantity of a product less the pieces of that product in all earlier returns of the order, damaged or not.
- **Live plant**: a product of the category `plants`.
- **Return**: one announced parcel, as defined on [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds).

## Requirements

### REQ-RET-SEND-001: Choose the ordered pieces to send back

**User Story:** As a signed-in customer, I want to choose how many pieces of each ordered product come back and see how many are still left, so that I return only pieces I bought and no more than once.

#### Acceptance Criteria

1. WHEN the return form is shown on a shipped order THEN THE shop SHALL show for each ordered product a number field named "line-<productId>" with the product's name, a minimum of 0, the ordered quantity as its maximum and 0 as its starting value.
2. WHEN the customer leaves a product's field at 0, below 0, or not a number THEN THE Orders service SHALL leave that product out of the return.
3. WHEN the customer sends the form THEN THE shop SHALL send one line for each named product with the typed quantity turned into a number.
4. WHEN a customer asks for a whole number of pieces up to the remaining pieces of that product THEN THE Orders service SHALL accept the line.
5. IF the customer asks for more pieces of a product than remain after earlier returns of the order THEN THE Orders service SHALL refuse the return with status 400 and the message "Of <product name> you can send back <remaining pieces>.".
6. IF the requested quantity of a product is not a whole number THEN THE Orders service SHALL refuse the return with status 400 and the message "Of <product name> you can send back <remaining pieces>.".
7. IF the customer sends no pieces above 0 THEN THE Orders service SHALL refuse the return with status 400 and the message "Please choose what you send back.".
8. IF a line names a product that is not in the order THEN THE Orders service SHALL answer status 404 with the message "We do not know this product.".
9. WHEN a customer announces a second return for the same order THEN THE Orders service SHALL store it beside the earlier returns and check it against the same piece limits.
10. WHEN the remaining pieces of a product are counted THEN THE Orders service SHALL count every earlier return of the same order, whatever its status and whether it was damaged.
11. WHEN a customer sends a picture with a return that is not marked damaged THEN THE Orders service SHALL keep the picture on the return.

### REQ-RET-SEND-002: Send pieces back within 30 days

**User Story:** As a customer, I want to know how long after the parcel was sent I can send pieces back, and be told when it is too late, so that I do not send a parcel the shop will refuse.

#### Acceptance Criteria

1. WHEN the customer announces a return that is not marked damaged less than 30 days after the order was shipped THEN THE Orders service SHALL accept it.
2. WHEN the order was shipped exactly 30 days before the announcement THEN THE Orders service SHALL accept a return that is not marked damaged.
3. IF more than 30 days have passed since the order was shipped THEN THE Orders service SHALL refuse a return that is not marked damaged with status 409 and the message "An order can be sent back within 30 days.".
4. WHEN the order was shipped 30 days ago or less, to the moment, and the customer sends a return that is not marked damaged for a product in the order whose category is not plants THEN THE Orders service SHALL accept the line if its quantity is a positive whole number no greater than the quantity of that product left to send back; a line with a quantity of 0 or less is dropped, a line with a fractional quantity or a quantity greater than the quantity left is refused, and if no line remains the whole return is refused.
5. WHEN the customer ticks **It arrived damaged** THEN THE 30-day window SHALL NOT apply and the seven-day damage limit of REQ-RET-DAMG-001 SHALL apply instead.

## Rules

- REQ-RET-SEND-003: THE 30 days SHALL be counted from the stored shipment time (`shippedAt`) to the moment of the announcement, in milliseconds, not from the day the parcel arrived.
- REQ-RET-SEND-004: THE return form and the return input SHALL ask for no reason for the return.

## Not part of this

- The return form on the order page, the return number, the customer's own order and the return statuses: [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds).
- The seven-day limit, the picture of the damage and a live plant sent back only when damaged: [Reporting damaged goods](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reporting-damaged-goods).
- How much money goes back, the refund to the card and a cancelled order that was charged: [Getting a refund](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/getting-a-refund).
- The desk page and the press **The parcel is here**: [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk).
- Putting saleable returned goods back on the shelf: [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).
- Free sending back and the bill Dapplepost sends the shop: the returns handbook promises it and no code does it.
- An opened bag of seeds is not taken back and the customer reads this before sending: a decision on SHP-23 says so and no code does it.
- The customer brings back a raised bed on the way: the returns handbook says so and no code does it.
- Printing a label for the way back: an open ticket asks for it (SHP-26); the customer writes the return number on the parcel by hand.