# Requirements Document: Move customers and invoices

## Introduction

The customers and invoices of the old desktop system move to Rental desk on 1 March 2027.

## What moves and what does not

| Old table or file | Moves | Reason |
| --- | --- | --- |
| cust | yes, without the fax number | nobody sends a fax any more |
| inv | in part | only invoices from 2025 on; older ones stay in the archive |
| tmp_import | no | left over from an import of 2014 |

## History and cut-off date

From 1 March 2027 Rental desk holds the truth. The invoices of 2025, 2026 and 2027 move.

## Requirements

### Requirement 1: Cleaning rules

**User Story:** As the bookkeeper, I want wrong records corrected by rules we have signed, so that Rental desk starts with data we can trust.

#### Acceptance Criteria

1. WHEN a customer has no country, or one that is not known, THEN THE migration SHALL set DE, and list the customer.
2. WHEN an invoice number is longer than 20 characters THEN THE migration SHALL keep its last 20 characters, and list the invoice.
3. IF an amount does not fit in 12 digits THEN THE migration SHALL leave the invoice out and list it.
4. WHEN a run ends THEN THE migration SHALL report the number of records each rule corrected and the number left out.

## Checks that must hold

_One row for each count or sum that must be the same in both systems._

| Check | Old count or sum | New count or sum | Allowed difference | Reason |
| --- | --- | --- | --- | --- |
| <number of customers> | <what is counted or summed in the old system> | <what is counted or summed in the new system> | <0> | <why a difference is allowed> |
