# Design Document: Order receipt

## Overview

This design meets the requirements of this spec, Order receipt (criteria 1.1 and 1.2): the order's page shows a receipt once the card is charged, and its Print button prints the receipt alone.

## Architecture

The order's page (`/orders/:number`, the `OrderPage` component) reads the order from the shop's API (`GET /api/orders/:number`), as it does today, and draws the receipt in the browser. Nothing new is stored and no route changes. The receipt is one more part of the page once the page has its order: how the page loads the order, and what it shows while loading or when the read fails, stay as they are.

## Components and Interfaces

- **Receipt.** A part of the order's page, shown once the order's `charged_at` is not null (meets 1.1). It lists the order number, `charged_at` in the Europe/London time zone as the day, the month's full name and the year (such as 19 December 2026: `Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' })`), and a row for each item with its name, quantity, unit price and line price (the unit price times the quantity), then the total, which is the sum of those line prices, as criterion 1.1 says. Every amount is in pounds sterling with two decimal places (such as £4.50), made from the whole pence the API sends. The Print button is under it.
- **Print.** The Print button calls the browser's `window.print()` (meets 1.2). A print style sheet hides everything on the page but the receipt, and hides the Print button.

## Data Models

None new. The receipt reads these fields, which `GET /api/orders/:number` already sends:

| Field | Type |
| --- | --- |
| order `number` | text, such as `CS-1042` |
| order `charged_at` | a UTC timestamp (ISO 8601), null until the card is charged; the API sets it only when the charge succeeds |
| item `name` | text |
| item `quantity` | a whole number, 1 or more |
| item `unit_price_pence` | a whole number of pence |

## Error Handling

- An order whose card is not charged yet (`charged_at` null, a declined card included) shows no receipt and no Print button.

## Testing Strategy

A component test of the receipt, run in the UTC time zone, for an order of two items, one of them with a quantity of 3, charged at `2026-06-19T23:30:00Z`, checks every amount and that the date reads 20 June 2026 (Europe/London is on summer time then); a second checks that an order with no `charged_at` shows no receipt. A browser test presses Print and checks that `window.print()` was called, then, with the page emulating print media, that the receipt shows and that the rest of the order's page and the Print button are hidden (meets 1.2).
