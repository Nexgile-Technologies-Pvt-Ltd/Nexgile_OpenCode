# Requirements Document: Inbox

## Requirements

### Requirement 1: Take in an invoice

**User Story:** As a clerk, I want invoices to arrive in one place, so that none is lost.

#### Acceptance Criteria

1. WHEN an email with a PDF arrives THEN THE system SHALL make an invoice of each PDF.
2. IF a file is no PDF THEN THE system SHALL keep the email and mark it as not readable.
3. WHEN an invoice was read THEN THE system SHALL show supplier, number, date and amount beside the picture.
4. IF a field could not be read THEN THE system SHALL leave it empty and mark it.

### Requirement 2: Correct what was read

#### Acceptance Criteria

1. WHEN the clerk changes a field THEN THE system SHALL keep the old value in the history.
2. WHEN the clerk presses "Send on" THEN THE system SHALL send the invoice to matching.
