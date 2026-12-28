# Requirements Document: Returns

## Introduction

A customer sends something back and gets the money for it. Shop staff decide by hand about a parcel that arrives damaged,
as they do today.

## Requirements

### Requirement 1: Ask for a return

**User Story:** As a customer, I want to send back what I do not like, so that I can order without fear.

#### Acceptance Criteria

1. WHEN a customer asks for a return within 14 days after the delivery THEN the shop SHALL send them a label for the parcel.
2. WHEN a customer asks later than that THEN the shop SHALL say until which day a return was possible.
3. WHEN the item is fresh food THEN the shop SHALL not take it back, except when it arrived spoiled.
4. WHEN a customer asked for a return THEN the shop SHALL confirm by email that it knows of it.

### Requirement 2: Pay the money back

**User Story:** As a customer, I want my money back, so that I can buy something else with it.

#### Acceptance Criteria

1. WHEN shop staff mark a parcel as arrived THEN the shop SHALL pay the price back to the card that paid it.
2. WHEN shop staff mark a parcel as arrived THEN the customer SHALL have the money soon.
3. WHEN the money is on its way THEN the shop SHALL say by email how much it is.
4. WHEN a return is asked for in time THEN the shop SHALL give the customer a label to put on the parcel.
