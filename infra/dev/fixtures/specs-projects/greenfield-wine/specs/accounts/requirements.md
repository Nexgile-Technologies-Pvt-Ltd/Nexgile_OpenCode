# Requirements: Accounts

## Introduction

Who can sign in to the wine shop, and what the shop keeps about them.

## Requirements

### Requirement 1: Sign in

**User Story:** As a customer, I want an account, so that I do not enter my address again.

#### Acceptance Criteria

1. WHEN a customer signs in with their email address and password THEN THE system SHALL show their own orders and nobody else's.
2. WHEN a grower signs in THEN THE system SHALL let them change the stock of their own wines only.
3. WHEN a person of the office signs in THEN THE system SHALL let them see every order and change every wine, and SHALL ask for a second factor.
4. WHEN somebody enters a wrong password ten times within an hour THEN THE system SHALL lock the account for 30 minutes.

### Requirement 2: What is kept

**User Story:** As a customer, I want my data gone when I leave, so that nobody uses it.

#### Acceptance Criteria

1. WHEN a customer deletes their account THEN THE system SHALL delete their name, address and email address within 30 days.
2. THE system SHALL keep invoices for ten years without the link to the account.
3. WHEN a person of the office changes an order or a wine THEN THE system SHALL record who changed it, when, and the values before and after, and SHALL keep that record for two years.
