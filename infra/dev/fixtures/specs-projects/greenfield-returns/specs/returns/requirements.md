# Requirements: Returns

## Introduction

How a customer sends goods back and gets their money, in every country of the shop.

## Requirements

### Requirement 1: Send goods back

**User Story:** As a customer, I want to send goods back, so that I only keep what I like.

#### Acceptance Criteria

1. WHEN a customer asks for a return within 14 days of the delivery THEN THE shop SHALL accept it without a reason.
2. WHEN a customer asks for a return THEN THE shop SHALL send a label for the parcel by email within 10 minutes.
3. WHEN goods arrive damaged and the customer reports it within 3 days of the order THEN THE shop SHALL send new goods free of charge.
4. IF the parcel is not back within 30 days of the label THEN THE shop SHALL close the return and tell the customer.

### Requirement 2: Get the money back

**User Story:** As a customer, I want my money back soon, so that I can order something else.

#### Acceptance Criteria

1. WHEN the warehouse has checked the goods THEN THE shop SHALL pay the price back the way it was paid.
2. WHEN the price is paid back THEN THE shop SHALL send the customer an email with the amount.
3. WHERE a customer chooses a voucher THE shop SHALL add 5 percent to its value.
