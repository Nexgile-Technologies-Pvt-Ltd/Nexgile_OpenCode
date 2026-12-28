# Requirements Document: Saved basket

## Introduction

A customer with an account finds their basket again, whenever and wherever they come back.

## Requirements

### Requirement 1: Keep the basket

**User Story:** As a customer, I want my basket to be there when I come back, so that I can order in the evening what I chose at noon.

#### Acceptance Criteria

1. WHEN a customer who is signed in changes the basket THEN the shop SHALL save it with their account.
2. WHEN a customer signs in on another device THEN the shop SHALL show the same basket there.
3. WHEN the same item comes into a saved basket with two quantities THEN the shop SHALL keep the higher one.
4. WHEN nobody opened a saved basket for 90 days THEN the shop SHALL empty it.
