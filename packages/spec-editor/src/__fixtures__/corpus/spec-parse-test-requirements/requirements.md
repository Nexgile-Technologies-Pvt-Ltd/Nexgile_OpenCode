# Requirements: Shopping cart

## Requirement 1: Add items

**User Story:** As a shopper, I want to add items, so that I can buy them later.

### Acceptance Criteria

1. WHEN a shopper adds an item THE SYSTEM SHALL show it in the cart
2. WHEN the item is out of stock THE SYSTEM SHALL refuse it with a message

## Requirement 2: Totals

**User Story:** As a shopper, I want a total, so that I know what I pay.

### Acceptance Criteria

1. WHEN the cart changes THE SYSTEM SHALL recompute the total
2. WHILE a discount code is applied THE SYSTEM SHALL show the discount
   as a separate line
3. THE SYSTEM SHALL round the total to two decimals
