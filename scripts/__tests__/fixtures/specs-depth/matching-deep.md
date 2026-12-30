# Requirements Document: Matching

## Introduction

A read invoice is compared with its purchase order. About half of the invoices have none: they need a cost centre.

## Requirements

### Requirement 1: Compare an invoice with its purchase order

**User Story:** As a clerk, I want each invoice compared with its purchase order, so that I only look at the ones that do not fit.

#### Acceptance Criteria

1. WHEN an invoice is sent on THEN THE system SHALL look for purchase orders of the same supplier and currency.
2. WHEN exactly one purchase order fits THEN THE system SHALL link the invoice to it.
3. IF two or more purchase orders fit THEN THE system SHALL show them to the clerk and choose none by itself.
4. IF an invoice names a purchase order that does not exist THEN THE system SHALL say which number was not found.
5. WHEN an invoice that is matched already is sent on again THEN THE system SHALL keep the first match. [Open: the sources do not say whether a matched invoice can be sent on again.]

### Requirement 2: Allow a small difference

**User Story:** As a clerk, I want small differences allowed, so that a rounding does not cost me an approval.

#### Acceptance Criteria

1. WHEN the amount differs by at most 2 percent and at most 50 euros THEN THE system SHALL count the amounts as equal.
2. IF the amount differs by more than 2 percent THEN THE system SHALL count the amounts as different.
3. IF the amount differs by more than 50 euros THEN THE system SHALL count the amounts as different.
4. THE system SHALL compare amounts with two decimal places, in the currency of the purchase order.

### Requirement 3: Say what became of it

**User Story:** As a clerk, I want to see the outcome at once, so that I know which invoices wait for me.

#### Acceptance Criteria

1. WHEN an invoice is matched THEN THE system SHALL send it on without approval.
2. WHEN an invoice is not matched THEN THE system SHALL show the reason in the list of invoices.
3. WHILE no invoice waits THE system SHALL show the sentence "Nothing to match".
4. THE system SHALL record who matched an invoice by hand, and when.

### Requirement 4: Match by hand

**User Story:** As a clerk, I want to choose the purchase order myself, so that a wrong number on the paper does not stop the invoice.

#### Acceptance Criteria

1. WHEN the clerk chooses a purchase order THEN THE system SHALL link the invoice to it.
2. IF somebody without the right "Match invoices" opens the page THEN THE system SHALL show the invoice without the button "Match".
3. IF two clerks match the same invoice at the same time THEN THE system SHALL keep the first match and tell the second clerk who was faster.
4. WHEN the clerk takes a match back THEN THE system SHALL put the invoice among those that are not matched.
5. IF the invoice is paid THEN THE system SHALL refuse to take the match back.

### Requirement 5: Go on without the ledger

**User Story:** As a clerk, I want to go on working when the ledger is away, so that invoices do not pile up.

#### Acceptance Criteria

1. IF the ledger does not answer within 10 seconds THEN THE system SHALL keep the invoice and try again every 5 minutes.
2. IF the ledger does not answer for 24 hours THEN THE system SHALL send a message to the person who looks after the ledger.
3. WHEN the ledger answers again THEN THE system SHALL match the invoices that waited, the oldest first.
4. WHEN a purchase order changes in the ledger THEN THE system SHALL match the invoices again that have no match yet.
5. THE system SHALL show dates in the time zone of the company.
