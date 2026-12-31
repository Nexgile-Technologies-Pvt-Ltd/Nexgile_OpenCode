# Returns and refunds

## Overview

Customers send goods back or report damage after a parcel has left the hall. A return starts on the page of a shipped order of the signed-in customer, who chooses the pieces, ticks **It arrived damaged** when that is the reason and adds a picture of the damage when there is one; the shop gives them a return number to write on the parcel. When the parcel reaches the hall a colleague at the desk presses **The parcel is here**, and the money goes back to the card that paid while saleable goods go back on the shelf.

The rules for damaged goods stand on [Reporting damaged goods](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reporting-damaged-goods); how pieces are chosen and sent within 30 days on [Sending goods back](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/sending-goods-back); how the money is worked out and refunded, and what happens to a cancelled order that was charged, on [Getting a refund](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/getting-a-refund). What the desk shows and the press **The parcel is here** belong to [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk), the pieces that go back on the shelf to [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall) and the email about the money to [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).

## Words

- **Return**: one parcel a customer announced as coming back, with a number such as `R-4f9a02c1`, the chosen lines, a damage flag, a picture when one was sent, an amount to refund and a status. In the code: `Return` in the returns table.
- **Announced**, **arrived**, **refunded**: the status of a return: announced when the customer announces it, arrived when a colleague marks the parcel as here, refunded when the payment service announces the refund. In the code: `status` of `Return`.
- **Return number**: the identifier of a return, made of "R-" and eight characters, which the customer writes on the parcel.
- **Order shipped time**: the stored time at which the order was marked shipped (`shippedAt`), from which the deadlines for returning and for reporting damage are counted.
- **Damaged return**: a return whose customer ticked **It arrived damaged** and sent a picture of the damage. In the code: `isDamaged` and `picture`.

## Requirements

### REQ-RET-001: Announce a return on a shipped order of my own

**User Story:** As a signed-in customer, I want to announce a return on my own shipped order and get a return number, so that the parcel can come back to the shop.

#### Acceptance Criteria

1. WHEN a signed-in customer opens the page of their own order whose status is shipped THEN THE shop SHALL show the heading "Send something back" and the return form.
2. WHEN the page of an order in any status other than shipped is shown THEN THE shop SHALL NOT show a return form on that page.
3. WHEN the customer sends the return form THEN THE shop SHALL ask the Orders service to announce a return with the customer's identity, the lines named by the form fields, whether **It arrived damaged** was ticked and the picture.
4. WHEN the Orders service announces a return THEN THE return SHALL be stored with status announced, the order's customer and email address, the announcement time, the chosen lines, the damage flag, the picture when one was sent and the refund amount.
5. WHEN a return is announced THEN THE return SHALL get a number formed of "R-" and the first 8 characters of a new identifier.
6. WHEN the return is announced THEN THE shop SHALL send the browser to the page of the order with the message "Please write <return number> on your parcel.".
7. IF the order has not left the hall THEN THE Orders service SHALL refuse the return with status 409 and the message "This order has not left our hall yet.".
8. IF the customer is not signed in THEN THE shop SHALL send them to the sign-in page with the order page as the page to come back to and the message "Please sign in first.".
9. IF the order is not known, belongs to another customer, or the request has no customer header THEN THE Orders service SHALL answer status 404 with the message "We do not know this order.".
10. IF a request to announce a return carries no customer identity, such as one from the desk, THEN THE Orders service SHALL answer status 404 with the message "We do not know this order.".
11. WHEN a customer announces a second return for the same order THEN THE Orders service SHALL keep it as a new return beside the earlier ones.
12. WHEN a picture is sent with a return THEN THE Orders service SHALL keep the picture's address in the return's picture field.
13. IF any check refuses the return THEN THE Orders service SHALL store no return.

### REQ-RET-002: See each return and its status on the order page

**User Story:** As a customer, I want to see each return with its number, its amount and its state, so that I know whether the parcel is expected, has arrived or the money is on its way.

#### Acceptance Criteria

1. WHEN the order page shows a return THEN THE shop SHALL show the line "Return <return number>, <amount>: <status phrase>".
2. WHEN a return's status is announced THEN THE status phrase SHALL be "we wait for your parcel".
3. WHEN a return's status is arrived THEN THE status phrase SHALL be "your parcel is here".
4. WHEN a return's status is refunded THEN THE status phrase SHALL be "your money is on its way".
5. WHEN an order has several returns THEN THE order page SHALL list them oldest first.
6. WHEN an order has no returns THEN THE order page SHALL show no return line.
7. WHEN the amount of a return is shown THEN THE shop SHALL show it in euros with two decimals followed by a space and the euro sign, such as "28.40 €".

## Rules

- REQ-RET-003: THE Orders service SHALL keep a return's amount, customer and email address as they were copied from the order when the customer announced it, also when the return's status changes.
- REQ-RET-004: THE shop SHALL offer no way to change the lines of an announced return or to take it back; only its status changes.
- REQ-RET-005: THE pages and words of returns SHALL be in English.
- REQ-RET-006: Sending something back SHALL cost the customer nothing, and Dapplepost SHALL send the shop the bill.

## Not part of this

- How long a customer has to send something back and how many pieces come back: [Sending goods back](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/sending-goods-back).
- The seven-day limit, the picture of the damage and what a live plant needs to come back: [Reporting damaged goods](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reporting-damaged-goods).
- How the refund amount is worked out, the refund to the card and the full refund of an order cancelled after it was charged: [Getting a refund](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/getting-a-refund).
- The page of the order at the desk, the picture of the damage there and the press **The parcel is here**: [Receiving a returned parcel at the desk](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/receiving-a-returned-parcel-at-the-desk).
- Putting saleable returned goods back on the shelf and keeping damaged or live-plant pieces out of the stock: [Stock in the hall](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/stock-in-the-hall).
- The email that says the refund is on its way: [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).
- What happens to the voucher when a customer cancels an order or sends goods back: no code returns a voucher or records it as unused again.
- Printing a label for the way back: an open ticket asks for it (SHP-26); the customer writes the return number on the parcel by hand.