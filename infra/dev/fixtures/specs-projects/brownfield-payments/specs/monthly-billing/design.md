# Design Document

## Overview

Monthly billing is five parts. Each part below is built and tested on its own; together they meet requirements 1 to 3.

## Components and Interfaces

### Monthly invoice

`createInvoice(accountId, month, usage, country)` makes one invoice per account and month, numbered per month (`INV-<month>-<n>`), with one line per usage record and tax by the account's country (criterion 1.1).

### Card charge with retries

`chargeInvoice(invoice, provider)` charges the invoice to the card on file; a declined card is tried twice more, then the charge fails (criterion 1.2).

### Failed payment email

When a charge fails, an email tells the account owner that the payment failed and how to update their card, within one hour (criterion 2.1).

### Refunds

A member of the billing team refunds a paid invoice in full or in part: the amount goes back to the card through the provider, and a credit note is numbered like invoices (criterion 3.1).

### Invoice PDF

Each invoice can be downloaded as a PDF with its number, lines, tax and total (criterion 1.3).

## Testing Strategy

- Each part has its own unit tests; one test bills an account for a month end to end with the provider's test card.
