# Preparing and packing an order

## Overview

After the waiting time in which a customer can change their mind, the catalogue service is asked whether every piece of the order is in the hall. It takes the pieces for the order out of the hall's count of each product, all at once or not at all: if any line asks for more pieces than the hall holds, it puts back what it already took and names the missing products, and the whole order is cancelled; the rest of the order is not sent. While an order waits for its card after a refusal, its pieces stay set aside for up to 24 hours after the first refusal; when the order ends before it is shipped, they go back to the hall. There is no partial parcel, no packing list and no marker that a parcel was packed; the parcel is packed from the pieces set aside and is shipped as described on [Shipping an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shipping-an-order). The stock count and the pieces set aside are described on [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall); what the customer is told is on [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders); the status changes after the stock answer are on [Orders being checked and confirmed](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/orders-being-checked-and-confirmed).

## Words

- **The hall's count**: the number of pieces of a product in the hall, stored on its stock record as `pieces`; pieces set aside for an order are already out of it.
- **Set aside**: the pieces an order has taken from the hall's count, recorded per product as `takenBy` under the order number.
- **Missing**: a product whose hall's count is less than the quantity of the order's line, or that has no stock record.
- **Refused order**: an order whose card was refused and that waits until 24 hours after the first refusal for the customer to pay again (see [Paying again after a refused card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-again-after-a-refused-card)).
- **Packed parcel**: the parcel the hall makes from the pieces set aside; the code keeps no state and no list for packing.

## Requirements

### REQ-ORDER-PACK-001: Set pieces aside for an order, all or none

**User Story:** As a customer whose order is being checked, I want the shop to keep my pieces out of the hall for me only if it has all of them, so that I am not promised a parcel that cannot be filled.

#### Acceptance Criteria

1. WHEN the catalogue service receives the message order.to-check for an order THEN THE shop SHALL compare each line's quantity with the hall's count of that product, in the order of the lines, unless the order already holds that product: then the product counts as available without comparing, even if the hall's count is below that line's quantity.
2. WHEN the hall's count of a product is at least the quantity of the line THEN THE shop SHALL take that quantity out of the hall's count, unless this order already took pieces of that product: then it takes nothing more.
3. WHEN the shop takes pieces for a line THEN THE shop SHALL record under the order number the quantity it took of that product.
4. WHEN the hall's count of a product is exactly the quantity of the line THEN THE shop SHALL count the line as filled.
5. IF the hall's count of a product is less than the quantity of the line THEN THE shop SHALL name that product as missing, unless this order already took pieces of that product: then it is not named missing.
6. IF a product of a line has no stock record THEN THE shop SHALL name that product as missing.
7. IF at least one product of the order is missing THEN THE shop SHALL put back every piece it took for the order in this check.
8. WHEN the check of an order is finished THEN THE shop SHALL send the message stock.answered with the order number and the list of missing product numbers.
9. WHEN no product of the order is missing THEN the list of missing product numbers in stock.answered SHALL be empty.
10. WHEN products are missing THEN THE list of missing product numbers SHALL name the product of each missing line in the order of the order's lines, so a product missing on two lines is named twice.
11. WHEN the same order is checked a second time THEN THE shop SHALL count a line whose pieces this order already took as filled and SHALL leave the hall's count unchanged, unless another line in the same check is missing: then the pieces this order took are put back into the hall and the order no longer holds them.
12. WHEN two orders ask for the last pieces of a product at the same moment THEN THE shop SHALL give the pieces to the check that changes the stock record first and SHALL name the product as missing to the other order.

### REQ-ORDER-PACK-002: Put pieces back when an order ends

**User Story:** As a shopper, I want pieces set aside for an order that is cancelled or unpaid to come back to the hall by themselves, so that the next customer can buy them.

#### Acceptance Criteria

1. WHEN the catalogue service receives the message stock.to-release for an order THEN THE shop SHALL add to the hall's count of each product the number of pieces recorded as taken by that order.
2. WHEN pieces of an order are put back THEN THE shop SHALL remove the order's record from the product.
3. WHEN pieces of an order are put back THEN THE shop SHALL leave the records of other orders for the same product as they are.
4. WHEN an order had taken no pieces of a product THEN THE shop SHALL leave the hall's count of that product unchanged.
5. WHEN the pieces of the same order are put back a second time THEN THE shop SHALL leave the hall's count unchanged.
6. IF a product has no stock record WHEN its pieces are to be put back THEN THE shop SHALL change nothing.
7. WHEN a refused order ends without being paid, whether the customer cancels it or the 24-hour wait ends it, THEN THE shop SHALL send the message stock.to-release for its lines at once.
8. WHEN the customer cancels an order while the hall is checking it and the hall answers that no product is missing THEN THE shop SHALL send the message stock.to-release for its lines.
9. WHEN the customer cancels an order while the hall is checking it and the hall answers that a product is missing THEN THE shop SHALL send no stock.to-release message for it.
10. WHEN the message stock.to-release names several lines THEN THE shop SHALL put back the pieces of each line on its own product's stock record.

### REQ-ORDER-PACK-003: Keep the pieces of a refused order set aside until it ends

**User Story:** As a customer whose card was refused, I want the pieces I ordered to stay set aside while I have time to pay again, so that my order can still be sent within the 24 hours.

#### Acceptance Criteria

1. WHILE an order is in status refused THEN THE shop SHALL keep the pieces set aside for it out of the hall's count.
2. WHEN a card is refused for the first time THEN THE shop SHALL set the order's waiting time to 24 hours after that refusal.
3. WHEN a card is refused again after the first time THEN THE shop SHALL keep the waiting time already set, unless the card has been refused three times: then the order SHALL be cancelled and the waiting time SHALL be cleared.
4. WHEN the customer pays within the waiting time THEN THE shop SHALL clear the order's waiting time.
5. WHEN the waiting time passes without payment THEN THE shop SHALL release the pieces of the order when the order is cancelled.
6. WHEN the card is refused for the third time THEN THE shop SHALL cancel the order and release its pieces at once.
7. WHEN the customer cancels a refused order THEN THE shop SHALL release its pieces at once.
8. WHEN a refused order is paid THEN THE shop SHALL send no stock.to-release message for it, so that its pieces stay set aside for the order.

## Rules

- REQ-ORDER-PACK-004: The stock record of a product holds the number of pieces in the hall and, for each order that took pieces, the quantity it took; the hall's count is the pieces not yet set aside for an order.
- REQ-ORDER-PACK-005: A change to a product's stock record runs while no other change to the same record runs, and a change that throws leaves the record as it was.

## Not part of this

- Recording the pieces in the hall after counting, the words "In stock", "Only a few left" and "Sold out" and the pieces returning to stock on a return are on [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall) and [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds).
- The status changes after the stock answer, the sold-out cancellation and the 24-hour ending of refused orders are on [Orders being checked and confirmed](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/orders-being-checked-and-confirmed).
- The emails of the shop, including the cancellation email and the email asking to pay again, are on [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).
- Taking a card and paying again after a refusal are on [Paying for an order by card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-for-an-order-by-card) and [Paying again after a refused card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-again-after-a-refused-card).
- Cancelling an order and the texts of the shop's pages are on [Cancelling an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/cancelling-an-order) and [Following and changing orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/following-and-changing-orders).
- Shipping is on [Shipping an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shipping-an-order). No packing list for the hall and no state "packed" exist in the code.