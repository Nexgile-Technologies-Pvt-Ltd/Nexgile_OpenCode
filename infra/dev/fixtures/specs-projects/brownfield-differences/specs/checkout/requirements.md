# Requirements Document

## Introduction

A shopper pays for a basket, and gets their money back when a manager agrees.

## Requirements

### Requirement 1

**User Story:** As a shopper, I want to pay for my basket, so that the items are sent to me.

#### Acceptance Criteria

1. WHEN an order is worth 50 euros or more THEN the system SHALL ship it for free.
2. WHEN 24 hours have passed since a payment link was sent THEN the system SHALL refuse the link.
3. WHEN an order is placed THEN the system SHALL send the shopper a confirmation by email.

### Requirement 2

**User Story:** As the owner of the shop, I want managers to decide about refunds, so that no money leaves by mistake.

#### Acceptance Criteria

1. IF somebody who is not a manager asks for a refund THEN the system SHALL refuse it.
