# Requirements Document: Payment

## Introduction

A customer pays by card, or later by invoice. Reminders for invoices that nobody paid come from the bookkeeping program
and are not part of this spec.

## Requirements

### Requirement 1: Pay by card

**User Story:** As a customer, I want to pay in one step, so that the order is done before my train comes.

#### Acceptance Criteria

1. WHEN a customer presses Pay THEN the shop SHALL charge the total that it shows and show the order number.
2. WHEN a guest presses Pay THEN the shop SHALL ask them to sign in before it takes the order.
3. WHEN the card is declined THEN the shop SHALL say so, and keep the basket and the delivery time for another try.
4. WHEN the payment service does not answer THEN the shop SHALL ask it again a few times.
5. WHEN the basket is empty THEN the shop SHALL switch the Pay button off.

### Requirement 2: Pay by invoice

**User Story:** As a regular customer, I want to pay after the parcel came, so that I see what I pay for.

#### Acceptance Criteria

1. WHEN a regular customer chooses the invoice THEN the shop SHALL put it into the parcel.
2. WHEN the parcel goes to Germany THEN the invoice SHALL be due after 14 days.
3. WHEN the parcel goes to Switzerland THEN the invoice SHALL be due after 30 days.
4. WHEN shop staff enter the number of an invoice THEN the shop SHALL show whether it is paid.
5. WHEN there is nothing in the basket THEN the shop SHALL not let the customer pay.
