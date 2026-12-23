# Requirements: Support assistant

## Introduction

The assistant answers what customers ask in the chat of the shop, so that the support team has time for the hard cases.

## Requirements

### Requirement 1: Answer questions about an order

**User Story:** As a customer, I want to ask where my order is, so that I do not have to wait for the support team.

#### Acceptance Criteria

1. WHEN a customer who is signed in asks about an order THEN THE assistant SHALL answer with the state of that order.
2. IF a customer asks about an order of somebody else THEN THE assistant SHALL say that it only knows the customer's own orders.

### Requirement 2: Answer from the help centre

**User Story:** As a customer, I want to ask how to return a part, so that I do not have to search for the page.

#### Acceptance Criteria

1. WHEN a page of the help centre answers a question THEN THE assistant SHALL answer with a link to that page.
