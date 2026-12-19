# Requirements Document

## Introduction

Accounts are billed each month for what they used, pay by card, and can get money back that they should not have paid.

## Requirements

### Requirement 1: Invoices and payment

**User Story:** As an account owner, I want a monthly invoice charged to my card, so that I pay for what I used.

#### Acceptance Criteria

1. WHEN a month ends, THE system SHALL make one invoice for each account that used the service, numbered per month, with tax by the account's country.
2. WHEN an invoice is made, THE system SHALL charge it to the account's card, and SHALL try a declined card twice more before the charge fails.
3. WHEN an account owner opens an invoice, THE system SHALL offer it as a PDF.

### Requirement 2: Failed payments

**User Story:** As an account owner, I want to know when a payment failed, so that I can update my card.

#### Acceptance Criteria

1. WHEN a charge fails, THE system SHALL email the account owner within one hour, saying how to update their card.

### Requirement 3: Refunds

**User Story:** As a member of the billing team, I want to refund an invoice, so that a customer gets back what they should not have paid.

#### Acceptance Criteria

1. WHEN a member of the billing team refunds a paid invoice in full or in part, THE system SHALL return the amount to the card and make a credit note numbered like invoices.
