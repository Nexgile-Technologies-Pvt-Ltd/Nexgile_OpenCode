# Checkout

## Overview

Checkout turns a **cart** into an order: the buyer picks how to pay, confirms, and gets a receipt by email.

## Terminology

| Term | Meaning here |
| --- | --- |
| Cart | The items a buyer chose, with their quantities |
| Saved card | A card the buyer kept for later; only its last four digits are shown |

## Requirements

1. WHEN a buyer confirms THEN the system SHALL charge the total once and show the order number.
2. WHERE the buyer has saved cards, the system SHALL offer them first, newest first.
   - A card that expired is shown greyed out and cannot be picked.

## Behaviour and rules

- A cart holds at most 100 lines; the 101st is refused with a message.
- Prices are in the shop's currency (€, $, ¥); a total of 0 skips payment.
- 決済 and 🔒 work in item names.

## Out of scope

Refunds (see [Refunds](refunds.md)) and invoices for companies.
