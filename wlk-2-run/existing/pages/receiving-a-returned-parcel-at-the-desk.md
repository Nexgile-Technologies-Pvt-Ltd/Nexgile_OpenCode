# Receiving a returned parcel at the desk

## Overview

A signed-in colleague opens the page of an order and sees its state, the customer's email address, its total, the delivery address, its items, the history of what happened and each return. Under a return whose status is announced there is the button **The parcel is here**. Pressing it asks the Orders service to mark that return as arrived; the shop then tells Payments and Stock, and the customer's refund and the return of saleable goods to the shelf continue there. Only a colleague signed in to the desk reaches the page, and every colleague may open the page of any order. Marking a parcel arrived works only for a return the customer has already announced; the customer's side of returns belongs to [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds), the refund itself to [Getting a refund](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/getting-a-refund), the pieces in the hall to [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall) and the email about the refund to [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).

## Words

- **Return**: one parcel a customer announced as coming back, with a number such as R-4f9a02c1, the items, a damage flag, a picture of the damage, an amount and a status.
- **Announced**, **arrived**, **refunded**: the stored status words of a return; a return starts as announced.
- **Order status**: one of the stored words submitted, checking, confirmed, refused, paid, shipped and cancelled.
- **History**: the list of entries stored on an order, each with a time, a status and an optional reason.
- **The damage**: the alternative text of the picture of a damaged return.

## Requirements

### REQ-HELP-RET-001: See an order and its returns at the desk

**User Story:** As a customer service colleague, I want one page with everything about an order, from its address to its returns and damage pictures, so that I can answer a customer who calls about it.

#### Acceptance Criteria

1. WHEN a signed-in colleague opens the page of an order THEN THE desk SHALL show the order's number in the page title "Order <number>".
2. WHEN the page of an order is shown THEN THE desk SHALL show the stored status word of the order.
3. WHEN the page of an order is shown THEN THE desk SHALL show the customer's email address.
4. WHEN the page of an order is shown THEN THE desk SHALL show the order's total in euros with two decimals.
5. WHEN the page of an order is shown THEN THE desk SHALL show the delivery address with the name, street, postcode and town.
6. WHEN the page of an order is shown THEN THE desk SHALL show each item as its quantity, its product name and its price each in euros.
7. WHEN the page of an order is shown THEN THE desk SHALL show under **What happened** each history entry with its date and time in UTC as YYYY-MM-DD HH:MM.
8. WHEN a history entry is shown THEN THE desk SHALL show its stored status word.
9. WHEN a history entry has a reason THEN THE desk SHALL show the reason in brackets after the status word.
10. WHEN an order has returns THEN THE desk SHALL show each return with its number as the heading "Return <number>", its items with quantities and its amount in euros.
11. WHEN a return is shown THEN THE desk SHALL show its stored status word.
12. WHEN a return arrived damaged THEN THE desk SHALL show the word "Damaged." in the return.
13. WHEN a return has a picture of the damage THEN THE desk SHALL show the picture with the alternative text "The damage" and a width of 320 pixels.
14. WHEN an order has no returns THEN THE desk SHALL show no return heading.
15. WHEN the page of an order is shown THEN THE desk SHALL show the link **Messages to this customer** to the messages page for the order's email address.
16. WHEN any signed-in colleague opens the page of any order THEN THE desk SHALL show the page of that order.
17. IF the order number is not known THEN THE desk SHALL show the page "That did not work" with the message "We do not know this order." and status 404.
18. IF the Orders service is asked for an order without a customer identity and without a colleague header THEN THE Orders service SHALL answer status 404 with the message "We do not know this order.".
19. IF the Orders service does not answer within 10 seconds THEN THE desk SHALL show the page "That did not work" with the message "A part of the shop (orders) does not answer at the moment. Please try again in a minute." and status 503.

### REQ-HELP-RET-002: Mark a returned parcel as arrived

**User Story:** As a customer service colleague, I want to press **The parcel is here** on a return whose parcel reached the hall, so that the customer's money goes back to them and saleable goods go back into stock.

#### Acceptance Criteria

1. WHEN an order has a return whose status is announced THEN THE desk SHALL show under that return a form with the button **The parcel is here** and a hidden field holding the order's number.
2. WHEN a return's status is arrived or refunded THEN THE desk SHALL show no **The parcel is here** button under that return.
3. WHEN a colleague presses **The parcel is here** THEN THE desk SHALL ask the Orders service to mark that return as arrived, with the return number in the address and the colleague header.
4. WHEN the Orders service marks a return arrived that was announced THEN THE return's status SHALL become arrived.
5. WHEN a return that was announced is marked arrived THEN THE shop SHALL send one event `return.arrived` with the return's number, order number, amount, items, damage flag and email address.
6. WHEN the event `return.arrived` is sent THEN THE Payments service and the Stock service SHALL each receive it.
7. WHEN the return is marked arrived THEN THE desk SHALL send the browser to the page of the order named in the form with the message "The money goes back to the customer.".
8. WHEN a return whose status is already arrived or refunded is marked arrived again THEN THE return SHALL keep its status.
9. WHEN a return whose status is already arrived or refunded is marked arrived again THEN THE shop SHALL send no `return.arrived` event.
10. WHEN two colleagues mark the same announced return arrived at the same moment THEN THE shop SHALL send one event `return.arrived`.
11. IF the return number is not known THEN THE desk SHALL show the page "That did not work" with the message "We do not know this return." and status 404.
12. IF a request to mark a return arrived reaches the Orders service without a colleague header THEN THE Orders service SHALL answer status 404 with the message "We do not know this page.".
13. IF the Orders service does not answer within 10 seconds when a colleague marks a return arrived THEN THE desk SHALL show the page "That did not work" with the message "A part of the shop (orders) does not answer at the moment. Please try again in a minute." and status 503.

## Rules

- REQ-HELP-RET-003: The returns of an order are shown in the order in which the customer announced them, oldest first.
- REQ-HELP-RET-004: The amount shown with a return is the amount stored when the customer announced it; the desk computes no amount.

## Not part of this

- How a customer announces a return, its limits and the picture of the damage: [Sending goods back](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/sending-goods-back), [Reporting damaged goods](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reporting-damaged-goods) and [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds).
- How much money goes back and the refund to the card: [Getting a refund](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/getting-a-refund).
- Putting returned goods back on the shelf and the number of pieces in the hall: [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).
- The email that says the refund is on its way: [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).
- Marking an order shipped, cancelling it or changing its address: [Shipping an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/shipping-an-order), [Cancelling an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/cancelling-an-order) and [Changing the delivery address](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/changing-the-delivery-address).
- The customer's own order page: [Viewing my orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/viewing-my-orders).
- Saving stock at the desk: [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).