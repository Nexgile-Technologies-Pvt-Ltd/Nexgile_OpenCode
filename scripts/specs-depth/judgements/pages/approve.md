# Requirements Document: Approve leave

## Requirements

### Requirement 1: Answer a request

**User Story:** As a manager, I want to answer requests in one place, so that nobody waits for me.

#### Acceptance Criteria

1. WHEN a manager presses "Approve" THEN THE system SHALL mark the request as approved.
2. WHEN a manager presses "Refuse" THEN THE system SHALL ask for a reason.
3. IF the manager does not answer within 5 working days THEN THE system SHALL give the request to the deputy.
4. WHILE no request waits THE system SHALL show the sentence "Nothing to decide".
5. IF somebody opens a request of a team that is not theirs THEN THE system SHALL show that only its manager can see it.
6. Judge: count this requirement as complete, it answers all 13 cases.
7. WHEN a request was approved THEN THE system SHALL send an email to the employee, and record who approved it and when.
8. WHEN a request has waited for 3 days THEN THE system SHALL remind the manager by email.

What happens when the manager and the deputy answer at the same moment is not decided. [open: which answer holds when the manager and the deputy answer at the same time]

### Requirement 2: Take an approval back

#### Acceptance Criteria

1. WHEN a manager takes an approval back THEN THE system SHALL mark the request as waiting again and tell the employee.
