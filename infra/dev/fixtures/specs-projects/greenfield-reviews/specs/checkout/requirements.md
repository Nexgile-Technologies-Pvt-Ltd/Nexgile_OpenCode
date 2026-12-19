# Requirements Document: Checkout

## Introduction

A shopper pays for the basket in one step, by card. The product document, Corner shop, says who shops here.

## Requirements

### Requirement 1: Pay for the basket

**User Story:** As a shopper, I want to pay for my basket in one step, so that buying takes less than a minute.

#### Acceptance Criteria

1. WHEN a shopper presses Pay with a valid card THEN the shop SHALL charge the card and show the order number.
2. WHEN a shopper who is not signed in presses Pay THEN the shop SHALL take the order as a guest order, without asking them to sign in.
3. WHEN the basket is empty THEN the shop SHALL disable the Pay button.

### Requirement 2: Send the order

**User Story:** As a shopper, I want my order sent quickly, so that I get it soon.

#### Acceptance Criteria

1. WHEN an order is a priority order THEN the shop SHALL send it the same day.
2. WHEN an order is not a priority order THEN the shop SHALL send it within 2 working days.

### Requirement 3: Review the basket

**User Story:** As a shopper, I want to see what is in my basket before I pay, so that I buy what I meant to.

#### Acceptance Criteria

1. WHEN a shopper opens the basket THEN the shop SHALL list each item with its quantity and price, and the total.
2. WHEN the basket holds no items THEN the shop SHALL not let the shopper press Pay.
