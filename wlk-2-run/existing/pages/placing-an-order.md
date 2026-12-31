# Placing an order

## Overview

A signed-in customer enters a delivery address at the checkout and confirms the order. The shop checks the address, takes the basket from the basket service, gives the order a number such as `QF-2026-000001` and stores it in the status submitted with a short time to change one's mind. The year of the number is the UTC year and the count begins again at 1 in each UTC year. A repeated send of the same checkout form gives back the same order. The checkout page itself is described on the page Placing and paying for orders; what happens after the wait is on [Orders being checked and confirmed](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/orders-being-checked-and-confirmed).

## Words

- **Address**: the name, street and number, postcode of five digits and town where the order goes.
- **Live plant**: a product of the category plants; seeds, bulbs, tools and raised beds are not live plants.
- **Island**: an address whose postcode begins with 99.
- **Grace time**: the time after placing an order during which the customer can change their mind. It is read from the setting `GRACE_MINUTES`.
- **Request identifier**: the value of the form field `request`, sent to Orders as `x-request-id`, by which a repeated send is recognised.
- **Order number**: `QF-<UTC year>-<six digits>`, for example `QF-2026-000001`.

## Requirements

### REQ-ORDER-PLCE-001: Enter a delivery address

**User Story:** As a customer, I want the shop to check the address I type, so that my order can reach me and I am told at once when it cannot.

#### Acceptance Criteria

1. WHEN the customer gives the address THEN THE shop SHALL trim spaces from the start and end of the name, street and number, postcode and town before using them.
2. IF the name is empty after trimming THEN THE shop SHALL refuse the address with "Please enter a name.".
3. IF the street and number is empty after trimming THEN THE shop SHALL refuse the address with "Please enter a street and a number.".
4. IF the postcode is empty after trimming THEN THE shop SHALL refuse the address with "Please enter a postcode.".
5. IF the town is empty after trimming THEN THE shop SHALL refuse the address with "Please enter a town.".
6. WHEN one part of the address has exactly 100 letters THEN THE shop SHALL accept it.
7. IF the name has more than 100 letters THEN THE shop SHALL refuse the address with "Please enter a name in at most 100 letters.".
8. IF the street and number has more than 100 letters THEN THE shop SHALL refuse the address with "Please enter a street and a number in at most 100 letters.".
9. IF the postcode has more than 100 letters THEN THE shop SHALL refuse the address with "Please enter a postcode in at most 100 letters.".
10. IF the town has more than 100 letters THEN THE shop SHALL refuse the address with "Please enter a town in at most 100 letters.".
11. IF the postcode does not consist of exactly five digits THEN THE shop SHALL refuse the address with "A postcode has five digits.".
12. WHILE the postcode begins with 99 WHEN the basket contains a live plant THEN THE shop SHALL refuse the order with "We cannot send live plants to the islands. Please take them out of your basket.".
13. WHILE the postcode begins with 99 WHEN the basket contains no live plant THEN THE shop SHALL accept the address.
14. WHEN the address is accepted THEN THE shop SHALL store it with the order as the trimmed name, street and number, postcode and town.

### REQ-ORDER-PLCE-002: Confirm the order and give it a number

**User Story:** As a customer, I want the shop to turn my basket into an order with a number and a short time to change my mind, so that I have a record of what I ordered and can still correct it.

#### Acceptance Criteria

1. IF the order is sent without a card reference THEN THE shop SHALL refuse it with "Please enter a card.".
2. IF the customer's basket is empty WHEN the order is placed THEN THE shop SHALL refuse it with "Your basket is empty.".
3. IF the total shown on the checkout page differs from the current total of the basket THEN THE shop SHALL refuse the order with "A price has changed since you opened this page. Please look at the new total.".
4. WHEN the checks pass THEN THE shop SHALL ask the basket service to mark the basket as ordered; the basket service SHALL remove the basket and return its lines, goods, voucher, delivery and total.
5. IF the basket is empty after the basket service is asked THEN THE shop SHALL refuse the order with "Your basket is empty.".
6. WHEN the order is created THEN THE shop SHALL record the customer, the email, the time of placing, the card reference, the lines with their category, the goods, the voucher, the delivery, the total and the address.
7. WHEN the order is created THEN THE shop SHALL give it the status submitted, shown on the page of the order as "We have your order", and SHALL write the first entry of its history with that status and the time of placing.
8. WHEN the order is created THEN THE shop SHALL set the time to change one's mind to the time of placing plus the minutes in the setting GRACE_MINUTES; the setting is 1 minute by default and 1 minute in compose.yaml.
9. WHEN the order is created THEN THE shop SHALL give it the number QF-<year>-<six digits>, with the year of the time of placing in UTC, and the number SHALL begin again at 1 in each UTC year.
10. WHEN the order is created THEN THE shop SHALL keep the voucher of the basket on the order only when the voucher counts; otherwise the order SHALL hold no voucher.
11. WHEN the order is created THEN THE shop SHALL save the order and send the message order.placed with the order number, the customer and the email.
12. IF the order is sent without a customer reference THEN THE order service SHALL refuse it with "We do not know this customer.".
13. WHEN the order is created THEN THE shop SHALL leave the waiting time for another card and the shipping time empty.
14. IF the basket service does not answer within 10 seconds WHEN the order is placed THEN THE order service SHALL refuse it with status 503 and the message "A part of the shop (basket) does not answer at the moment. Please try again in a minute.".

### REQ-ORDER-PLCE-003: A double click makes one order

**User Story:** As a customer on a slow connection, I want a second click on "Order and pay" to give me the same order, so that I do not receive two parcels.

#### Acceptance Criteria

1. WHEN the order service receives a request with a request identifier for the first time THEN THE shop SHALL reserve that identifier while the order is made.
2. WHEN the order service receives the same request identifier again after the order was made THEN THE shop SHALL answer with the order of the first request and SHALL make no other order.
3. WHEN two requests with the same identifier arrive at the same moment THEN THE shop SHALL make one order and answer both with it, unless the first request is still working after 10 seconds: then the second request is refused with status 503.
4. IF the first request is still being worked on after 100 checks of 100 milliseconds THEN THE shop SHALL refuse the other request with status 503 and the message "We are still working on your order. Please look at \"My orders\" in a minute.".
5. WHEN the order is made THEN THE shop SHALL store the order number under the request identifier.
6. IF making the order fails THEN THE shop SHALL free the request identifier so that the customer can try again with it.
7. WHEN an order request arrives without a request identifier THEN THE shop SHALL make a new order each time.
8. WHEN the checkout page is opened THEN the form SHALL carry a new request identifier.
9. IF two sends with different request identifiers try to order the same basket at the same moment THEN THE shop SHALL make one order and refuse the other with "Your basket is empty.".

## Rules

- REQ-ORDER-PLCE-004: The order service reads the length of the wait to change one's mind from the setting GRACE_MINUTES: when the setting is absent or empty it uses 1 minute, and when the value is not a number or is below 0 the order service does not start.
- REQ-ORDER-PLCE-005: The counter of order numbers starts at 0 for each year and is raised by 1 for each order, while the record of the counter is locked so that no number is given twice.

## Not part of this

- The checkout page, the sign-in and the saving of the address on the account are on Placing and paying for orders.
- Changing the address after the order is on [Changing the delivery address](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/changing-the-delivery-address).
- After the time to change one's mind, checking the stock, confirming the order and cancelling when something is sold out are on [Orders being checked and confirmed](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/orders-being-checked-and-confirmed).
- The email "Your order <number>" is on [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).
- Keeping the card and charging it are on the page Paying for an order by card.
- What a voucher is worth and when it counts is on [Shopping basket and vouchers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shopping-basket-and-vouchers) and [Voucher codes](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/voucher-codes).
- Ordering as a gift and paying by invoice are on their own pages; no code does them today.