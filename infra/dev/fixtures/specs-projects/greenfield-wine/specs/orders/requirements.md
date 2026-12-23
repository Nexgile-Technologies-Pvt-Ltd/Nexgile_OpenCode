# Requirements: Orders

## Introduction

From the list of wines to a paid order.

## Requirements

### Requirement 1: Find a wine

**User Story:** As a customer, I want to find a wine that fits, so that I do not read the whole list.

#### Acceptance Criteria

1. WHEN a customer searches for a name, a grape or a region THEN THE system SHALL list the wines that have the word, 24 on a page, the ones in stock first.
2. WHEN a customer filters by price or colour THEN THE system SHALL show only the wines that fit and say how many there are.
3. WHEN no wine fits THEN THE system SHALL say so and name the three wines sold most.

### Requirement 2: Pay

**User Story:** As a customer, I want to pay for my cart, so that the wine is sent to me.

#### Acceptance Criteria

1. THE system SHALL show every price in euros with VAT, and SHALL round the VAT for each line of the order to the cent, half a cent up.
2. WHEN a customer enters a postcode that does not exist or leaves a mandatory field empty THEN THE system SHALL mark the field, say what is wrong in one sentence and keep everything else that was entered.
3. IF the payment service does not answer within 10 seconds THEN THE system SHALL keep the cart, say that nothing was charged and offer to try again.
4. WHEN a customer cancels the payment at their bank THEN THE system SHALL show the cart again as it was.
5. WHEN a customer presses Pay twice THEN THE system SHALL create one order and charge it once.
6. THE system SHALL take at most 60 bottles in one order, and SHALL name that limit when a customer adds more.
7. WHEN two customers order the last bottle at the same time THEN THE system SHALL sell it to the one whose payment arrives first and tell the other one before they pay.

### Requirement 3: Hear about an order

**User Story:** As a customer, I want to know where my wine is, so that somebody is at home.

#### Acceptance Criteria

1. WHEN an order is paid THEN THE system SHALL send the customer an email with its number within one minute.
2. WHEN a parcel leaves the grower THEN THE system SHALL send the customer an email with the day of delivery. The customer can turn this email off in the account.
3. WHEN the stock of a wine falls below 12 bottles THEN THE system SHALL send its grower an email once.
