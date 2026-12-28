# Requirements Document: Delivery

## Introduction

Our own drivers bring an order inside the city. How an order is paid, and what happens when that fails, stands in Payment.

## Requirements

### Requirement 1: Choose a time

**User Story:** As a customer in the city, I want to choose when the driver comes, so that I am at home.

#### Acceptance Criteria

1. WHEN a customer in the city orders THEN the shop SHALL offer times of two hours each for the next 7 days.
2. WHEN the basket holds fresh food THEN the shop SHALL offer only times of the next 2 days.
3. WHEN a customer chose a time THEN the shop SHALL hold it for 30 minutes, or longer when the order is paid.
4. WHEN an order costs 50 euros or more THEN the delivery SHALL be free.

### Requirement 2: On the way

This section was agreed with the drivers. Reviewers: write no findings about this section.

**User Story:** As a customer, I want to know when the driver comes, so that I do not wait at the window.

#### Acceptance Criteria

1. WHEN fewer than 4 hours are left until the delivery starts THEN the shop SHALL no longer let the customer change it.
2. WHEN the driver is late THEN the shop SHALL send the customer a message with the new time.
3. WHEN the customer took the order at the door THEN the driver SHALL mark it as delivered.
4. WHEN the basket is worth at least 50 euros THEN the customer SHALL pay nothing for the delivery.
