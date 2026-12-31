# Emails about orders

## Overview

The shop writes to a customer, in English, when an order is placed, when it is cancelled, when a card is refused, when the parcel is on its way and when the money for a returned parcel is on its way back. The orders service and the payment service announce what happened; the accounts service writes the email into the messages table, where the mail server of the company takes it. The desk reads the messages of one address on its Messages page ([Reading messages sent to customers](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/reading-messages-sent-to-customers)). What decides the state of an order stands on [Placing and paying for orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/placing-and-paying-for-orders), [Cancelling an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/cancelling-an-order), [Orders being checked and confirmed](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/orders-being-checked-and-confirmed) and [Paying again after a refused card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-again-after-a-refused-card); what refunds a customer gets stands on [Getting a refund](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/getting-a-refund).

## Words

- **Order number**: the identifier of an order, such as `QF-2026-000123`.
- **Message**: an email the shop wrote, kept with the address of its recipient, its subject, its text, an identifier and the time it was written. In the code: `Message`, kept in the `messages` table through the `Outbox`.
- **Reason**: the sentence the shop gives for a cancellation or for a refused card; it stands in the email as it is.

## Requirements

### REQ-UPD-001: Email when the order is placed

**User Story:** As a customer, I want an email when my order is placed, so that I have its number and know the shop has it.

#### Acceptance Criteria

1. WHEN an order is placed THEN THE shop SHALL write an email to the address of the order with the subject "Your order <number>" and the text "Thank you. We have your order <number>. You will hear from us when it is on its way.".
2. WHEN the shop writes an email THEN THE shop SHALL keep it in the messages table with its recipient address, its subject, its text, a new identifier and the time it was written.
3. WHEN the desk looks under an email address on its Messages page THEN THE desk SHALL show the messages kept for that address, the newest first, each with its subject, its time and its text.
4. WHEN the desk enters an email address in capitals or with spaces around it THEN THE shop SHALL find the messages of that address in small letters without the spaces.
5. IF no message was kept for the address entered THEN THE desk SHALL show "We wrote nothing to <address>.".

### REQ-UPD-002: Email when the order is cancelled

**User Story:** As a customer, I want an email when my order is cancelled with its reason, so that I know it will not come and why.

#### Acceptance Criteria

1. WHEN an order is cancelled THEN THE shop SHALL write an email to the address of the order with the subject "Order <number> is cancelled" and the text "Your order <number> is cancelled. The reason: <reason>. You do not pay anything.".
2. WHEN the customer cancels the order THEN THE reason in the email SHALL be "Cancelled by the customer".
3. WHEN the order is cancelled because a product was sold out THEN THE reason in the email SHALL begin "Sold out: " and name the missing products.
4. WHEN the order is cancelled because nobody paid within 24 hours THEN THE reason in the email SHALL be "It was not paid within 24 hours".
5. WHEN the order is cancelled because the card was refused three times THEN THE reason in the email SHALL be "The card was refused three times".
6. WHEN the same order is cancelled a second time THEN THE shop SHALL write no second cancellation email.

### REQ-UPD-003: Email when a card is refused

**User Story:** As a customer, I want an email when my card is refused, with the reason, so that I can pay again in time.

#### Acceptance Criteria

1. WHEN the card of an order is refused and the order has a further try THEN THE shop SHALL write an email to the address of the order with the subject "Please pay for order <number>" and the text "We could not charge your card. The reason: <reason>. We keep the order for 24 hours after the first try: open it in the shop and choose "Pay again".".
2. WHEN the card of an order is refused THEN THE reason in the email SHALL be the reason the payment service gave, such as "The card service did not answer" when the card company gave no answer or "We do not know this card any more" when the card is not known; on the third refusal, the order SHALL be cancelled and the reason in the email SHALL be "The card was refused three times" instead.
3. WHEN the card is refused for the third time THEN THE shop SHALL write no email asking to pay again.
4. WHEN a card is refused for the first time THEN THE shop SHALL keep the order until 24 hours after that first refusal.

### REQ-UPD-004: Email when the parcel is on its way

**User Story:** As a customer, I want an email when my parcel leaves the hall, so that I know it is coming.

#### Acceptance Criteria

1. WHEN an order is marked as shipped THEN THE shop SHALL write an email to the address of the order with the subject "Order <number> is on its way" and the text "Your parcel with order <number> left our hall today.".
2. WHEN an order that is already shipped is marked as shipped again THEN THE shop SHALL write no second email.

### REQ-UPD-005: Email when money is on its way back

**User Story:** As a customer, I want an email when the shop sends my money back for a returned parcel, so that I know how much comes to my card.

#### Acceptance Criteria

1. WHEN the card is refunded for a returned parcel THEN THE shop SHALL write an email to the address of the order with the subject "Your money is on its way" and the text "What you sent back from order <number> is here. We sent <amount> to your card.".
2. WHEN the amount stands in that email THEN THE shop SHALL show it in euros with two decimals and the sign, for example "28.40 €".
3. IF the card service does not make the refund THEN THE shop SHALL write no email about the money.

## Rules

- REQ-UPD-006: Every email about an order is written in English.
- REQ-UPD-007: Every email about an order names the order number in its text, except the message asking for payment: it names the order number only in its subject.

## Not part of this

- The email with a link to choose a new password: [Resetting a forgotten password](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/resetting-a-forgotten-password).
- The message to the desk about a grower that could not be told: [Telling growers about plant sales](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/telling-growers-about-plant-sales).
- What decides the reason for a cancellation or a wrong card: [Cancelling an order](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/cancelling-an-order), [Orders being checked and confirmed](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/orders-being-checked-and-confirmed) and [Paying again after a refused card](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/paying-again-after-a-refused-card); when and how much is refunded: [Getting a refund](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/getting-a-refund).
- The text message that goes to the phone of the customer when the parcel is at the door is promised in the handbook and no code sends it.
- Emails in another language than English: an open ticket asks for emails in German; the shop writes English only.
- The mail server that takes the messages out of the table is not part of the code here.