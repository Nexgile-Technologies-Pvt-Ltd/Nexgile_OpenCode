# Changing the delivery address

## Overview

A signed-in customer changes the delivery address of an order on the page of the order while the order shows "We have your order". The form under the heading "Another address" is filled from the address stored on the order; the customer sends it, the shop checks each part and the five-digit postcode, and the orders service refuses an island postcode when the order contains a live plant. Once the order has gone on, the orders service refuses the change with the message that the label is printed already. Changing the address of an order does not change the address saved on the customer's account.

## Words

- **Address**: the name, street and number, postcode and town where the order goes.
- **Live plant**: a product of the category plants; seeds, bulbs, tools and raised beds are not live plants.
- **Island**: an address whose postcode begins with 99.
- **Label printed already**: the refusal message shown when the order's state is no longer "We have your order".
- **Order page**: the page titled "Order <order number>" in the shop.

## Requirements

### REQ-TRACK-ADDR-001: Change the address while the order has not gone on

**User Story:** As the owner of an order that has not gone on, I want to type another address on the page of my order and save it, so that the parcel goes where I live now.

#### Acceptance Criteria

1. WHILE the page of an order shows "We have your order" THE shop SHALL show the heading "Another address" with the fields "Name", "Street and number", "Postcode" and "Town", each marked required and filled with the address stored on the order, and the button "Change the address".
2. WHILE the page of an order shows any other state THE shop SHALL show no form to change the address.
3. WHEN the owner sends the form THEN THE shop SHALL send the name, street and number, postcode and town to the orders service as a change of the address of that order.
4. WHEN the orders service accepts the change THEN THE orders service SHALL replace the address stored on the order with the trimmed address and SHALL keep every other field of the order.
5. WHEN the change is accepted THEN THE shop SHALL return to the page of the order with the message "We send it to the new address.".
6. WHEN the owner sends another address for the same order while it shows "We have your order" THEN THE orders service SHALL keep the address sent last, unless the address is invalid (a name, a street and a number, a postcode and a town are each required and no longer than the longest allowed length, and the postcode has exactly five digits; then the request is refused with status 400), the order is unknown (then the request is refused as not found with status 404 and "We do not know this order."), or the address is on an island and the order has a live-plant line (then the request is refused with status 409 and "We cannot send live plants to the islands. Please take them out of your basket.").
7. IF the order service refuses the change THEN THE shop SHALL return to the page the form came from with the refusal message shown on top.
8. IF a person who is not signed in sends the change form THEN THE shop SHALL send them to the sign-in page with the message "Please sign in first." and bring them back to the page of the order afterwards.
9. IF the change names an order of another customer or an order number that does not exist, or arrives without a customer identity as a request from the desk does THEN THE orders service SHALL answer status 404 with the message "We do not know this order." and change nothing.
10. IF the orders service does not answer within 10 seconds WHEN the change is sent THEN THE shop SHALL return to the page the form came from with the message "A part of the shop (orders) does not answer at the moment. Please try again in a minute.".
11. IF the order's state is not "We have your order" WHEN the change is sent THEN THE orders service SHALL refuse with status 409 and the message "The label is printed already. The address can no longer be changed.", unless the address is invalid (then the request is refused with status 400) or the order is unknown (then the request is refused as not found with status 404 and "We do not know this order.").
12. IF an address with a postcode that begins with 99 is sent for an order that contains at least one live plant THEN THE orders service SHALL refuse the change with status 409 and the message "We cannot send live plants to the islands. Please take them out of your basket.".
13. WHEN an address with a postcode that begins with 99 is sent for an order that contains no live plant THEN THE orders service SHALL accept the change.

### REQ-TRACK-ADDR-002: The checks an address must pass

**User Story:** As the shop, I want the address to be complete and valid, so that a parcel can reach the customer.

#### Acceptance Criteria

1. WHEN the owner sends an address THEN THE shop SHALL trim spaces from the start and end of the name, street and number, postcode and town before checking them.
2. IF the name is empty after trimming THEN THE shop SHALL refuse the address with status 400 and the message "Please enter a name.".
3. IF the street and number is empty after trimming THEN THE shop SHALL refuse the address with status 400 and the message "Please enter a street and a number.".
4. IF the postcode is empty after trimming THEN THE shop SHALL refuse the address with status 400 and the message "Please enter a postcode.".
5. IF the town is empty after trimming THEN THE shop SHALL refuse the address with status 400 and the message "Please enter a town.".
6. WHEN a part of the address has exactly 100 letters THEN THE shop SHALL accept that part.
7. IF the name has more than 100 letters THEN THE shop SHALL refuse the address with status 400 and the message "Please enter a name in at most 100 letters.".
8. IF the street and number has more than 100 letters THEN THE shop SHALL refuse the address with status 400 and the message "Please enter a street and a number in at most 100 letters.".
9. IF the postcode has more than 100 letters THEN THE shop SHALL refuse the address with status 400 and the message "Please enter a postcode in at most 100 letters.".
10. IF the town has more than 100 letters THEN THE shop SHALL refuse the address with status 400 and the message "Please enter a town in at most 100 letters.".
11. IF the postcode does not consist of exactly five digits THEN THE shop SHALL refuse the address with status 400 and the message "A postcode has five digits.".
12. WHEN every part of the address is non-empty, at most 100 letters and the postcode has five digits THEN THE orders service SHALL accept the address.
13. IF the request body holds no readable data THEN THE orders service SHALL refuse the change with status 400 and the message "The request holds no readable data.".

## Rules

- REQ-TRACK-ADDR-003: Changing the address of an order does not add an entry to the order's history and sends no message to the customer.
- REQ-TRACK-ADDR-004: Changing the address of an order does not change the address saved on the customer's account; the saved address is written only when an order is placed (see [Placing and paying for orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/placing-and-paying-for-orders)).

## Not part of this

- The address checks when an order is placed: [Placing an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/placing-an-order) and [Placing and paying for orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/placing-and-paying-for-orders).
- The delivery prices, areas and trucks: [Delivery areas, times and prices](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/delivery-areas-times-and-prices) and [Raised beds and cold frames by truck](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/raised-beds-and-cold-frames-by-truck).
- The address saved on the account and the checkout: [Managing a customer account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/managing-a-customer-account) and [Placing and paying for orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/placing-and-paying-for-orders).
- The action forms of the page of an order, who may see it and its other actions: [Following and changing orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/following-and-changing-orders), [Viewing my orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/viewing-my-orders), [Cancelling an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/cancelling-an-order) and [Paying again after a refused card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-again-after-a-refused-card).