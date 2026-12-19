# Requirements Document: Stock alerts

## Introduction

A shopper who finds an item out of stock can ask, on the item's page, to be emailed when it is back, signed in or not. Staff restock items as they do today; this spec adds the alert and its email.

## Requirements

### Requirement 1: Ask for an alert

**User Story:** As a shopper, I want to ask for an email when an item is back in stock, so that I can buy it then.

#### Acceptance Criteria

1. WHEN a shopper enters an email address on the page of an item that is out of stock and presses Tell me THEN the shop SHALL keep the address for that item and show "We will email you when it is back."
2. WHEN a shopper asks for an alert for an item with an address that already waits for that item THEN the shop SHALL keep one alert for them and show the same message.

### Requirement 2: Send the alert

**User Story:** As a shopper, I want the email soon after the item is back, so that I can buy it before it runs out again.

#### Acceptance Criteria

1. WHEN staff set the stock of an item from 0 to more than 0 THEN the shop SHALL email every address waiting for that item within 15 minutes, with a link to the item's page, and stop keeping those addresses.
2. WHEN an alert has waited 90 days without its item coming back THEN the shop SHALL stop keeping its address.
