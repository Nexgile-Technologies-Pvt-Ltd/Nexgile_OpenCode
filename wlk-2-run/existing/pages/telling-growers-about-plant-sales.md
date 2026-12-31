# Telling growers about plant sales

## Overview

Some plants grow at nurseries the shop works with, such as Dellbrook Nursery. After an order is paid, the accounts service tells each such nursery how many of its plants were sold in that order, in a message to the nursery's computer that holds no detail of the customer. Every message is tried three times; when the computer still does not answer successfully, the desk gets an email at desk@quillfern.test, which a colleague reads on the desk's Messages page ([Reading messages sent to customers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reading-messages-sent-to-customers)). What makes an order paid stands on [Placing and paying for orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/placing-and-paying-for-orders) and [Paying for an order by card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-for-an-order-by-card); the emails the shop writes to customers stand on [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).

## Words

- **Grower**: a nursery that grows some of the shop's plants and wants to know how many are sold. In the code: `Grower`, a record of the `growers` table.
- **Paid order**: an order whose card was charged; in the code the event `order.paid`.
- **Telling a grower**: sending the computer of the grower a message that an order was paid, with that grower's plants and quantities.
- **Try**: one attempt to reach the computer of the grower; three tries in all (in the code `TRIES`).
- **Desk email**: the email written to desk@quillfern.test when a grower could not be told.

## Requirements

### REQ-GROW-001: Tell a grower what was sold of its plants

**User Story:** As a nursery that grows plants for the shop, I want to hear after each paid order how many pieces of my plants were sold, so that I know what to replace.

#### Acceptance Criteria

1. WHEN an order is paid THEN THE shop SHALL send to each grower that has at least one product of the order a message that the order was paid, with the order number and, for each of that grower's plants in the order, the product reference and the quantity.
2. WHEN an order has none of a grower's plants THEN THE shop SHALL send no message to that grower.
3. WHEN an order has plants of two growers THEN THE shop SHALL send each grower a message with only that grower's plants.
4. WHEN the shop tells a grower THEN THE message SHALL hold no name, address or other detail of the customer.
5. WHEN the shop tells a grower THEN THE message SHALL be a POST to the address of the grower's computer with the content type "application/json".

### REQ-GROW-002: Try three times, then tell the desk

**User Story:** As a colleague at the desk, I want an email when a grower's computer could not be told, so that I can call the nursery.

#### Acceptance Criteria

1. IF the computer of the grower does not answer with a success status THEN THE shop SHALL try again, up to three tries in all; after three failed tries, THE shop SHALL send a message to the desk saying that the grower was not told about the order and asking to call the grower.
2. WHEN the shop tries a grower again THEN THE shop SHALL wait 5 seconds before the second try and before the third try.
3. IF a try takes longer than 10 seconds THEN THE shop SHALL count that try as failed.
4. IF the computer of the grower answers with an error status THEN THE shop SHALL count that try as failed and try again.
5. WHEN the computer of the grower answers with a success status THEN THE shop SHALL make no further try and SHALL write no email to the desk.
6. IF the computer of the grower still does not answer with a success status after three tries THEN THE shop SHALL write an email to desk@quillfern.test with the subject "<grower> was not told about <order number>" and the text "We tried three times. Please call <grower>.".
7. WHEN the shop writes the desk email THEN THE shop SHALL keep it in the messages table under the address desk@quillfern.test.

## Rules

- REQ-GROW-003: A grower is a record of the growers table of the accounts service with an id, a name, the address of its computer and the product references of its plants; for a paid order the shop tells each grower in that table only about its own plants on the order, and only when at least one is on it; if the grower's address gives no successful response in three tries, each of at most 10 seconds, the grower is not told and the desk is sent a message that the grower was not told.

## Not part of this

- What the grower's computer does with the message.
- Keeping the list of growers: there is no desk page for it; the growers stand in the growers table (the seed data holds Dellbrook Nursery for lady-fern, hosta and barrenwort).
- Calling a nursery: the email to the desk asks a person to call; the shop calls nobody.
- What makes an order paid: [Paying for an order by card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-for-an-order-by-card).
- The emails about orders to customers: [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders).
- Reading messages at the desk: [Reading messages sent to customers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reading-messages-sent-to-customers).