# Requirements: Returns Germany

## Introduction

How a customer in Germany sends goods back and gets their money. Copied from Returns in October 2026.

Corrected on 3 December 2026: the time to report damaged goods was counted from the order, which nobody can keep when the parcel takes four days. It counts from the delivery. This mistake was in the text for every country.

## Requirements

### Requirement 1: Send goods back

**User Story:** As a customer, I want to send goods back, so that I only keep what I like.

#### Acceptance Criteria

1. WHEN a customer asks for a return within 30 days of the delivery THEN THE shop SHALL accept it without a reason.
2. WHEN a customer asks for a return THEN THE shop SHALL send a label for the parcel by email within 10 minutes.
3. WHEN goods arrive damaged and the customer reports it within 3 days of the delivery THEN THE shop SHALL send new goods free of charge.
4. IF the parcel is not back within 30 days of the label THEN THE shop SHALL close the return and tell the customer.
5. THE shop SHALL show the form for a withdrawal that German law asks for on the page of every return.

### Requirement 2: Get the money back

**User Story:** As a customer, I want my money back soon, so that I can order something else.

#### Acceptance Criteria

1. WHEN the warehouse has checked the goods THEN THE shop SHALL pay the price back the way it was paid.
2. WHEN the price is paid back THEN THE shop SHALL send the customer an email with the amount.
