# Requirements Document: Basket merge

## Introduction

Two out of three customers fill a basket before they sign in. When they sign in, the guest's basket and the basket that
is saved with the account become one. How a basket is saved stands in Saved basket.

## Requirements

### Requirement 1: One basket after signing in

**User Story:** As a customer, I want to keep what I chose before I signed in, so that I do not look for it a second time.

#### Acceptance Criteria

1. WHEN a guest signs in THEN the shop SHALL put every item of the guest's basket into the saved basket.
2. WHEN both baskets hold the same item THEN the shop SHALL add the two quantities.
3. WHEN the baskets have become one THEN the shop SHALL keep the new basket on this device only.
4. WHEN the baskets have become one THEN the shop SHALL ask the price service for the price of each item and show it.
5. WHEN a guest signs in and the account has no saved basket THEN the shop SHALL save the guest's basket as it is.

### Requirement 2: Say what happened

**User Story:** As a customer, I want to know what became of my basket, so that I do not order something by mistake.

#### Acceptance Criteria

1. WHEN signing in changed the basket a lot THEN the shop SHALL say above the basket what is new.
2. WHEN a guest signs in THEN the shop SHALL show the new basket fast enough.

### Requirement 3: The basket of a guest

**User Story:** As a guest, I want my basket to stay when I close the page, so that I can come back to it.

#### Acceptance Criteria

1. WHEN a guest puts an item into the basket THEN the shop SHALL keep the basket on this device.
