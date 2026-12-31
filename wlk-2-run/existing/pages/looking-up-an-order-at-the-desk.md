# Looking up an order at the desk

## Overview

A signed-in colleague enters an order number or a customer's email address in one field on the page **Find an order**. An order number in the form QF- followed by four digits, a hyphen and six digits leads straight to the page of that order. Any other value is searched as an email address in the Orders service. The list shows the orders of that customer, newest first, ten on a page, with links to the other pages and to the messages written to that address. The page of one order belongs to [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk); reading messages belongs to [Reading messages sent to customers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reading-messages-sent-to-customers); signing in belongs to [Signing in to the support desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/signing-in-to-the-support-desk).

## Words

- **Order number**: the number of an order in the form QF-YYYY-NNNNNN, such as QF-2026-000123, with four digits for the year and six for the number.
- **List of orders**: the table of the orders of one customer on the page **Find an order**, one row for each order.
- **Newer** and **Older**: the links to the page before and the page after the list of orders.

## Requirements

### REQ-HELP-LOOK-001: Find an order by its number or a customer's email

**User Story:** As a customer service colleague, I want to enter an order number or an email address in one field and see the matching order or the customer's orders, so that I can answer a customer who calls about it.

#### Acceptance Criteria

1. WHEN a signed-in colleague opens **Find an order** THEN THE desk SHALL show a form with the field **Order number or email** and the button **Find**.
2. WHEN a colleague submits a value in the form THEN THE desk SHALL keep that value in the field **Order number or email**.
3. WHEN a colleague submits a value in the form of an order number, in any use of large and small letters THEN THE desk SHALL send the browser to the page of that order with the number in capitals.
4. WHEN a colleague submits a non-empty value that is not an order number THEN THE desk SHALL ask the Orders service for the orders whose email address equals the value in small letters.
5. WHEN the list shows the orders of a customer THEN THE desk SHALL put the newest order first.
6. WHEN a customer has more than ten orders THEN THE desk SHALL show at most ten orders on one page.
7. WHEN the list shows an order THEN THE desk SHALL show its order number as a link to the page of that order.
8. WHEN the list shows an order THEN THE desk SHALL show the day it was placed in the form YYYY-MM-DD.
9. WHEN the list shows an order THEN THE desk SHALL show its total in euros with two decimals.
10. WHEN the list shows an order THEN THE desk SHALL show the stored status word of the order.
11. WHEN the list shown is not the last page THEN THE desk SHALL show the link **Older** to the page after.
12. WHEN the list shown is not the first page THEN THE desk SHALL show the link **Newer** to the page before.
13. WHEN a colleague follows **Older** or **Newer** THEN THE desk SHALL show the page chosen with the same value in the field **Order number or email**.
14. WHEN the page asked for is above the last page, below 1 or not a number THEN THE desk SHALL show the last or the first page of the list.
15. WHEN no order has that email address THEN THE desk SHALL show the sentence "Nothing found for "<value>".".
16. WHEN the field is empty or holds only spaces THEN THE desk SHALL show the form alone, with no list and no "Nothing found" sentence.
17. WHEN the list holds at least one order THEN THE desk SHALL show the link **Messages to this customer** to the messages page for the entered value.
18. IF the Orders service does not answer within 10 seconds THEN THE desk SHALL show the page "That did not work" with the message "A part of the shop (orders) does not answer at the moment. Please try again in a minute." and status 503.
19. IF the Orders service is asked for the orders of an email address without a colleague header THEN THE Orders service SHALL answer status 404 with the message "We do not know this page.", unless a customer header is present: then it SHALL answer that customer's own orders and ignore the email address.

## Rules

- REQ-HELP-LOOK-002: Spaces at the start and end are ignored: only a value in the form QF- followed by four digits, a hyphen and six digits, with the letters in any case, is treated as an order number; every other non-empty value is searched in lowercase as an email address.
- REQ-HELP-LOOK-003: The search opens an order directly when the whole value, after trimming, has the form QF- followed by four digits, a hyphen and six digits, with QF in either letter case; otherwise it finds only orders whose email address equals the whole value in small letters, and a part of an address, another address and a customer's name find nothing.

## Not part of this

- The page of an order and its returns, which belongs to [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk); the order number in the list links there.
- Reading the messages of a customer, which belongs to [Reading messages sent to customers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reading-messages-sent-to-customers); the link **Messages to this customer** leads there.
- Signing in to the desk, which belongs to [Signing in to the support desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/signing-in-to-the-support-desk).
- The customer's own list of orders in the shop, [Viewing my orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/viewing-my-orders).
- Searching by a part of an email address, by a customer's name, or by a part of an order number.
- The stock page and the pieces in the hall, which belong to [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).