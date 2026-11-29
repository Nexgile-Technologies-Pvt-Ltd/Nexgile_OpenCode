# Requirements Document: Cart

## Introduction

A shopping cart.

## Requirements

### Requirement 1: Add items

**User Story:** As a shopper, I want to add items, so that I can buy them

#### Acceptance Criteria

1. WHEN the shopper adds an item THEN THE cart SHALL contain that item
2. IF the quantity is zero or negative THEN THE cart SHALL reject the item

### Requirement 2: Totals

#### Acceptance Criteria

1. WHILE the cart is not empty THE cart SHALL show a total equal to the sum of line totals
2. WHERE discounts are enabled THE cart SHALL apply at most one discount code
