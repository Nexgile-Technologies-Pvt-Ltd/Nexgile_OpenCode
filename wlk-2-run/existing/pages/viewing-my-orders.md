# Viewing my orders

## Overview

A signed-in customer opens **My orders** from the shop's menu and sees their past orders, the newest first, ten on a page. Each order leads to its page, titled "Order <order number>", which shows the state, contents, sums, delivery address, what happened when and the returns of the order, together with the actions its state allows (see [Following and changing orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/following-and-changing-orders)). The shop writes to the customer by email about the order (see [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders)); the handbook also promises a text message when the parcel is at the door, which no code sends. The page shows the stored times in UTC and the words in English.

## Words

- **My orders**: the page and the menu link that list the orders of the signed-in customer, ten on a page, newest first.
- **Order page**: the page titled "Order <order number>".
- **State**: the word the shop shows for what an order is doing: "We have your order", "We look whether everything is there", "Your card is being charged", "Your card was refused", "Paid, we pack your parcel", "On its way" or "Cancelled".
- **History**: the list under "What happened" on the order page; each entry has the day and time, the state word and, when there is one, the reason in brackets.
- **Return**: a return kept for the order, shown on the order page with its number, its amount and one of the words "we wait for your parcel", "your parcel is here" or "your money is on its way".
- **Order number**: `QF-<year>-<six digits>`, for example `QF-2026-000123`.

## Requirements

### REQ-TRACK-LIST-001: See my orders, the newest first

**User Story:** As a signed-in customer, I want to see my past orders newest first, ten on a page, so that I can find the order I want to follow.

#### Acceptance Criteria

1. WHEN a signed-in customer opens My orders THEN THE shop SHALL show the page titled "My orders" with the orders of that customer's account only, newest first and ten on a page, or "You have not ordered anything yet." when there are none.
2. WHEN My orders shows orders THEN THE shop SHALL list at most ten orders on a page, the newest first by the time each was placed.
3. WHEN My orders shows an order THEN THE shop SHALL show its order number as a link to its order page, the day it was placed as the first ten characters of its stored time (YYYY-MM-DD), its total in euros with two decimals and the euro sign, and the state word of the order.
4. WHEN the customer has no orders THEN THE shop SHALL show "You have not ordered anything yet." and SHALL show no table.
5. WHEN My orders shows a page after the first THEN THE shop SHALL show the link "Newer" to the page before, unless the page has no orders: then it shows "You have not ordered anything yet." and no "Newer" link.
6. WHEN My orders shows a page before the last THEN THE shop SHALL show the link "Older" to the page after.
7. IF the page in the address is missing, not a number or below 1 THEN THE shop SHALL show the first page; if it is above the last page it SHALL show the last page, and a fractional page SHALL count as its whole-number part.
8. IF the page in the address is after the last page THEN THE shop SHALL show the last page.
9. WHEN the customer has orders THEN THE shop SHALL count the pages as the smallest number of pages of ten that holds all the customer's orders, and at least one page.
10. IF a person who is not signed in opens My orders THEN THE shop SHALL send them to the sign-in page with the message "Please sign in first." and bring them back to My orders afterwards.
11. IF the orders service does not answer within 10 seconds WHEN My orders is opened THEN THE shop SHALL show the page "That did not work" with the message "A part of the shop (orders) does not answer at the moment. Please try again in a minute." and status 503.

### REQ-TRACK-LIST-002: Open one order and read what happened

**User Story:** As a signed-in customer, I want to open one of my orders and see its state, contents, sums, address and history, so that I know where it is and what I bought.

#### Acceptance Criteria

1. WHEN the owner opens the page of an order THEN THE shop SHALL show the page titled "Order <order number>" with the state word of the order at the top.
2. WHEN the order page shows an order in status submitted, checking, confirmed, refused, paid, shipped or cancelled THEN THE shop SHALL show the word "We have your order", "We look whether everything is there", "Your card is being charged", "Your card was refused", "Paid, we pack your parcel", "On its way" or "Cancelled".
3. WHEN the order page shows the contents THEN THE shop SHALL list each line as "<quantity> × <name>" with the line total in euros.
4. WHEN the order page shows the sums THEN THE shop SHALL show Goods, Voucher with its code and minus its worth when the order has a voucher, Delivery as "free" when it is 0 and its amount otherwise, and Total, each amount in euros with two decimals.
5. WHEN the order page shows the address THEN THE shop SHALL show "To: <name>, <street>, <postcode> <town>" from the address stored on the order.
6. WHEN the order page shows what happened THEN THE shop SHALL show the heading "What happened" and one line for each history entry with the day and time as YYYY-MM-DD HH:MM of the stored time, the state word of that entry and the reason in brackets when the entry has one.
7. WHEN the order has returns THEN THE order page SHALL show each return with "Return <number>", its amount in euros and one of the words "we wait for your parcel", "your parcel is here" or "your money is on its way".
8. WHEN the order has no returns THEN THE order page SHALL show no return line.
9. IF a customer opens the page of an order that belongs to another customer or of an order number that does not exist THEN THE shop SHALL show the page titled "Not found" with the message "We do not know this order." and the link "To the first page".
10. IF a person who is not signed in opens the page of an order THEN THE shop SHALL send them to the sign-in page with the message "Please sign in first." and bring them back to the page of the order afterwards.
11. IF the orders service does not answer within 10 seconds WHEN the page of an order is opened THEN THE shop SHALL show the page "That did not work" with the message "A part of the shop (orders) does not answer at the moment. Please try again in a minute." and status 503.
12. WHEN the order has no voucher THEN THE order page SHALL show no Voucher row.

## Rules

- REQ-TRACK-LIST-003: The day on My orders and the day and time on the page of an order are taken from the stored time in UTC: the day is the first ten characters (YYYY-MM-DD) and the time of a history entry is characters 12 to 16 (HH:MM); no time zone is shown.
- REQ-TRACK-LIST-004: Amounts on My orders and the page of an order are shown in euros with two decimals followed by a space and the euro sign, such as "28.40 €".
- REQ-TRACK-LIST-005: My orders and the page of an order are written in English.

## Not part of this

- The actions on the page of an order and who may use them: [Following and changing orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/following-and-changing-orders), [Cancelling an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/cancelling-an-order), [Changing the delivery address](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/changing-the-delivery-address), [Paying again after a refused card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-again-after-a-refused-card) and [Sending goods back](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/sending-goods-back).
- The emails about an order: [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).
- A text message when the parcel is at the door: promised in the handbook, no code sends it.
- The desk's find page, its list of orders and the page of an order at the desk: [Customer service desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/customer-service-desk), [Looking up an order at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/looking-up-an-order-at-the-desk) and [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk).
- The rules of returns and refunds: [Returns and refunds](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/returns-and-refunds), [Reporting damaged goods](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reporting-damaged-goods), [Sending goods back](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/sending-goods-back) and [Getting a refund](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/getting-a-refund).