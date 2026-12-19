# Requirements Document

## Introduction

The checkout takes a customer from a full cart to a paid order.

## Requirements

### Requirement 1

**User Story:** As a customer, I want to review my cart and pay for it, so that the books are sent to me.

#### Acceptance Criteria

1. WHEN the customer opens the checkout THEN the system SHALL show the cart's books, their prices and the total.
2. WHEN the customer pays with a valid card THEN the system SHALL create the order and show its number.
3. WHEN the card is refused THEN the system SHALL keep the cart and say why the payment failed.

### Requirement 2

**User Story:** As a customer, I want an email after I pay, so that I have a record of my order.

#### Acceptance Criteria

1. WHEN an order is created THEN the system SHALL send the customer a confirmation email within one minute.
