# Requirements Document: Approval

## Requirements

### Requirement 1: Ask the right person

#### Acceptance Criteria

1. WHEN an invoice of up to 5,000 euros is not matched THEN THE system SHALL ask the head of the cost centre.
2. WHEN an invoice of more than 5,000 euros is not matched THEN THE system SHALL ask the head of finance too.
3. IF nobody answers within 3 working days THEN THE system SHALL ask the deputy.

### Requirement 2: Approve or refuse

#### Acceptance Criteria

1. WHEN a person approves THEN THE system SHALL record the name and the time.
2. WHEN a person refuses THEN THE system SHALL ask for a reason.
3. IF the invoice was changed meanwhile THEN THE system SHALL ask again.
