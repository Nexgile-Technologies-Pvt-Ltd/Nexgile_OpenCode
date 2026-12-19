# Requirements Document: Order receipt

## Introduction

Once the card for an order is charged, the order's page shows a receipt that the shopper can print. An order always holds at least one item, since the checkout takes no empty basket. Who may open an order's page, and what happens before the card is charged (a declined card included), are for the shopper accounts and checkout specs to say, not this document.

## Requirements

### Requirement 1: Show the receipt

**User Story:** As a shopper, I want a receipt on my order's page, so that I have a record of what I paid.

#### Acceptance Criteria

1. WHEN the shop has charged the card for an order THEN the order's page SHALL show a receipt with the order number, the date the card was charged in UK time (such as 19 December 2026), and for each item its name, quantity, unit price and line price (the unit price times the quantity), then the total of the line prices, every amount in pounds sterling with two decimal places (such as £4.50), and SHALL show a Print button under the receipt, outside it.
2. WHEN a shopper presses the Print button THEN the shop SHALL open the browser's print dialog, with a printed page that holds the receipt alone, without the rest of the order's page or the Print button.
