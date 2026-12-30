# Requirements Document: Hand-over to the ledger

## Requirements

### Requirement 1: Send approved invoices

#### Acceptance Criteria

1. WHEN an invoice is approved or matched THEN THE system SHALL send it to the ledger.
2. IF the ledger refuses an invoice THEN THE system SHALL show the reason to the clerk.
3. WHEN the ledger confirms THEN THE system SHALL mark the invoice as handed over.

### Requirement 2: Pay in time

#### Acceptance Criteria

1. WHILE a discount can still be had THE system SHALL show the last day for it.
2. WHEN the last day for the discount is tomorrow THEN THE system SHALL remind the person who has to approve.
