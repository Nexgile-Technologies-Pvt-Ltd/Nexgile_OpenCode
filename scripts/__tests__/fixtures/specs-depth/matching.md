# Requirements Document: Matching

## Introduction

A read invoice is compared with its purchase order. What fits in supplier, amount and currency goes on without approval; the rest waits for a person. The amounts may differ by 2 percent, and by 50 euros at most.

## Requirements

### Requirement 1: Compare an invoice with its purchase order

**User Story:** As a clerk, I want each invoice compared with its purchase order, so that I only look at the ones that do not fit.

#### Acceptance Criteria

1. WHEN an invoice is sent on THEN THE system SHALL look for a purchase order with the same supplier, amount and currency.
2. WHEN a purchase order fits THEN THE system SHALL mark the invoice as matched and send it on without approval.
3. IF no purchase order fits THEN THE system SHALL mark the invoice as not matched and send it to approval.
