# Following and changing orders

## Overview

Signed-in customers follow and change their orders in the shop. **My orders** lists their past orders, and the page of an order shows what the order is doing and offers the actions that its state allows: cancelling it while it has not gone on, changing its delivery address before it goes on, paying again after a refused card and sending something back once it is on its way. This page gathers those actions and says who may see and change an order; [Viewing my orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/viewing-my-orders) describes the list and the page of an order, [Cancelling an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/cancelling-an-order) the cancellation and [Changing the delivery address](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/changing-the-delivery-address) the address change, while paying again and sending something back belong to [Paying again after a refused card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-again-after-a-refused-card), [Sending goods back](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/sending-goods-back) and [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds). An order cannot be given more or fewer pieces; a customer cancels it and orders again.

## Words

- **My orders**: the list of the orders of the signed-in customer.
- **Order page**: the page of one order in the shop, titled "Order <order number>".
- **State**: the word the shop shows for what an order is doing: "We have your order", "We look whether everything is there", "Your card is being charged", "Your card was refused", "Paid, we pack your parcel", "On its way" or "Cancelled".
- **Owner**: the customer whose account placed the order.
- **Desk**: the customer service application; a colleague there may look up an order but cannot cancel it or change its address.
- **Order number**: `QF-<year>-<six digits>`, for example `QF-2026-000123`.

## Requirements

### REQ-TRACK-001: See which actions an order allows

**User Story:** As the owner of an order, I want the page of my order to show only the actions that its state allows, so that I can follow or change it without calling the shop.

#### Acceptance Criteria

1. WHILE the page of an order shows "We have your order" THE shop SHALL show the button "Cancel the order" and the heading "Another address" with the address form and the button "Change the address".
2. WHILE the page of an order shows "We look whether everything is there" THE shop SHALL show the button "Cancel the order" and SHALL show no form to change the address.
3. WHILE the page of an order shows "Your card was refused" THE shop SHALL show the heading "Pay again" with the card form and the button "Pay again", and the button "Cancel the order".
4. WHILE the page of an order shows "On its way" THE shop SHALL show the heading "Send something back" with the return form and the button "Send back".
5. WHILE the page of an order shows "Your card is being charged" THE shop SHALL show no button and no form to change the order.
6. WHILE the page of an order shows "Paid, we pack your parcel" THE shop SHALL show no button and no form to change the order.
7. WHILE the page of an order shows "Cancelled" THE shop SHALL show no button and no form to change the order.

### REQ-TRACK-002: Keep an order to its owner

**User Story:** As a customer, I want only me to see and change my order while the desk may look it up, so that nobody else can read my address or change what I ordered.

#### Acceptance Criteria

1. IF a person who is not signed in opens My orders THEN THE shop SHALL send them to the sign-in page with the message "Please sign in first." and bring them back to My orders afterwards.
2. IF a person who is not signed in opens the page of an order THEN THE shop SHALL send them to the sign-in page with the message "Please sign in first." and bring them back to the page of that order afterwards.
3. IF a customer opens the page of an order of another customer or of an order number that does not exist THEN THE orders service SHALL answer status 404 with the message "We do not know this order.".
4. WHEN the shop receives status 404 for the page of an order THEN THE shop SHALL show the page titled "Not found" with the message "We do not know this order." and the link "To the first page".
5. IF a customer sends the cancellation or the address change of an order that is not theirs THEN THE orders service SHALL answer status 404 with the message "We do not know this order." and change nothing.
6. IF a request to cancel an order or to change its address carries no customer identity, as a request from the desk does THEN THE orders service SHALL answer status 404 with the message "We do not know this order." and change nothing.
7. WHEN a colleague at the desk opens the page of any order THEN THE orders service SHALL answer with the order and its returns.

## Rules

- REQ-TRACK-003: The shop's order pages are written in English.
- REQ-TRACK-004: An order cannot be given more or fewer pieces; a customer who wants other pieces cancels the order and orders again.

## Not part of this

- The list of orders and what the page of an order shows besides its actions: [Viewing my orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/viewing-my-orders).
- Cancelling an order, changing its address, paying again and sending something back: [Cancelling an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/cancelling-an-order), [Changing the delivery address](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/changing-the-delivery-address), [Paying again after a refused card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-again-after-a-refused-card), [Sending goods back](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/sending-goods-back) and [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds).
- The emails about an order: [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).
- Looking up an order at the desk: [Customer service desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/customer-service-desk) and [Looking up an order at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/looking-up-an-order-at-the-desk).
- Changing the number of pieces of an order: not offered.