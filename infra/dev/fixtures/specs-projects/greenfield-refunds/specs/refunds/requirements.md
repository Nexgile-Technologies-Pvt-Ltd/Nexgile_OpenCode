# Requirements Document: Refunds

## Introduction

A customer asks for a return in their account, sends the item back and gets the money.

## Requirements

### Requirement 1: Ask for a return

**User Story:** As a customer, I want to send back an item I do not like, so that I get my money back.

#### Acceptance Criteria

1. WHEN a customer asks to return an item within 30 days of its delivery THEN the shop SHALL accept the return and send a label.
2. WHEN a customer asks to return a gift card THEN the shop SHALL refuse and say that gift cards cannot be returned.

### Requirement 2: Pay the refund

**User Story:** As a customer, I want the money on the card I paid with, so that I do not have to give my bank details.

#### Acceptance Criteria

1. WHEN the returns desk has checked an item THEN the shop SHALL pay the refund to the payment method of the order.
