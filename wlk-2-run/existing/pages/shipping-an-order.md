# Shipping an order

## Overview

A colleague of customer service records that a paid order has been handed to the carrier by sending a shipping request to the orders service. The order gets the status shipped, shown on the page of the order as "On its way", its history gets an entry and the shipping time is stored; the orders service then sends the message order.shipped once, and the accounts service writes the email described on [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders). Shipping is refused for an order that is not paid, and from 1 December to 15 February (UTC) for any order that contains live plants; seeds, bulbs, tools and raised beds may be shipped then. A second shipping request for the same order changes nothing and sends no second message. No page of the desk or the shop has a button for shipping (see [Customer service desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/customer-service-desk)), and no job or timer ships an order; nothing in the code tells a carrier about the parcel, stores a tracking number or sends a text message. Only an order that the card payment made paid can be shipped (see [Paying for an order by card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-for-an-order-by-card) and [Paying again after a refused card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-again-after-a-refused-card)); the shipping time is the day from which the return periods are counted (see [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds)); the status "On its way" is shown on the order pages (see [Viewing my orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/viewing-my-orders)).

## Words

- **Shipped**: the status of an order handed to the carrier; shown on the page of the order as "On its way". It stays the last status of an order.
- **Shipping time**: the time stored on the order as `shippedAt`, in UTC as an ISO 8601 string.
- **Live plant**: a product of the category plants; seeds, bulbs, tools and raised beds are not live plants.
- **Frost time**: 1 December to 15 February, judged by the UTC month and day.
- **Colleague**: a member of customer service who sends a request with the colleague reference, as the desk does for a colleague who has signed in (see [Customer service desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/customer-service-desk)).

## Requirements

### REQ-ORDER-SHIP-001: Mark a paid order as shipped

**User Story:** As a colleague of customer service, I want to record that a paid order has been handed to the carrier, so that the order shows "On its way" and the customer is told once.

#### Acceptance Criteria

1. WHEN a colleague sends the shipping request for an order in status paid THEN THE shop SHALL change the order's status to shipped, unless the order has at least one line of the category plants during frost time: then the shop shall refuse the request.
2. WHEN the order is changed to shipped THEN THE shop SHALL add to its history an entry with status shipped, the current time and no reason.
3. WHEN the order is changed to shipped THEN THE shop SHALL set its shipping time to the current time as an ISO 8601 string in UTC.
4. WHEN the order is changed to shipped THEN THE shop SHALL send the message order.shipped once with the order number and the customer's email.
5. WHEN the shipping request is sent for an order already shipped THEN THE shop SHALL leave its status, history and shipping time as they are and SHALL send no message.
6. IF the order's status is not paid and not shipped THEN THE shop SHALL refuse the request with status 409 and the message "Only a paid order can be shipped.".
7. IF no order has the given number THEN THE shop SHALL refuse the request with status 404 and the message "We do not know this order.".
8. IF the request has no colleague reference, including a customer's request THEN THE shop SHALL refuse it with status 404 and the message "We do not know this page.".
9. WHEN two shipping requests for the same paid order arrive at the same moment THEN THE shop SHALL record one shipment with one shipping time and SHALL send one order.shipped message.
10. WHEN the order is shipped THEN THE shop SHALL keep status shipped; no shipping rule changes it back.

### REQ-ORDER-SHIP-002: Keep parcels with live plants in the hall during the frost months

**User Story:** As a customer who ordered live plants in the cold months, I want the shop to keep the parcel until the frost is over, so that the plants arrive alive.

#### Acceptance Criteria

1. WHILE the current UTC date is in December or January, or is 1 to 15 February, WHEN a colleague sends the shipping request for an order in status paid with at least one line of a product of the category plants THEN THE shop SHALL refuse the request with status 409, code frost and the message "Plants are not shipped before 16 February."; an order already shipped is returned unchanged, and any other order not in status paid is refused with code not_paid.
2. WHEN the UTC date is 30 November THEN THE shop SHALL allow the shipping of an order with live plants.
3. WHEN the UTC date is 1 December THEN THE shop SHALL refuse the shipping of an order with live plants.
4. WHEN the UTC date is 15 February THEN THE shop SHALL refuse the shipping of an order with live plants.
5. WHEN the UTC date is 16 February THEN THE shop SHALL allow the shipping of an order with live plants.
6. WHEN the order contains no line of the category plants THEN THE shop SHALL allow the shipping in the frost months.
7. IF the shipping request is refused for frost THEN THE shop SHALL leave the order in status paid with its history unchanged.
8. WHEN a shipping request was refused for frost THEN THE shop SHALL refuse the same request again with the same message as long as the frost time lasts.
9. WHEN the order is already shipped and the shipping request is sent again during the frost time THEN THE shop SHALL leave the order unchanged and SHALL send no message.
10. THE shop SHALL judge the frost time by the UTC month and day of the current time of the orders service.

## Rules

- REQ-ORDER-SHIP-003: The shipping request exists only as the route POST /orders/:id/shipped of the orders service; no page or route of the desk or the shop calls it, and no job or timer marks an order as shipped.
- REQ-ORDER-SHIP-004: A shipped order keeps status shipped; the only later changes of a shipped order are its returns, which are kept as separate records (see [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds)).

## Not part of this

- The email written for a shipped order is on [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).
- The status "On its way" on the pages of the shop and the desk, the order history and the order list are on [Viewing my orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/viewing-my-orders) and [Customer service desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/customer-service-desk).
- Paying for the order before it can be shipped is on [Paying for an order by card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-for-an-order-by-card) and [Paying again after a refused card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-again-after-a-refused-card).
- Sending something back after shipping is on [Sending goods back](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/sending-goods-back) and [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds).
- The parcel, its packing and the hand-over to the carrier: the code records the hand-over but contacts no carrier and stores no tracking number.
- A text message to the customer's phone when the parcel is at the door: promised in the handbook, no code sends it.