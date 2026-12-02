# Requirements Document: Session timeout

### Requirement 1: End idle sessions

**User Story:** As a signed-in person, I want my session to end after 30 minutes without activity, so that an unattended device does not stay signed in.

#### Acceptance Criteria

1. WHEN 30 minutes pass without a request from the session THEN THE system SHALL end the session.
2. IF a request arrives with an ended session THEN THE system SHALL answer with status 401 and the code session_expired.

### Requirement 2: Warn before the end

**User Story:** As a signed-in person, I want a warning before my session ends, so that I can keep working without signing in again.

#### Acceptance Criteria

1. WHEN 28 minutes pass without a request from the session THEN THE system SHALL show a warning with a Stay signed in button.
2. WHEN the person presses Stay signed in THEN THE system SHALL extend the session by 30 minutes.

### Requirement 3: Keep work that was not saved

**User Story:** As a person editing a document, I want my unsaved text kept when my session ends, so that I do not lose work.

#### Acceptance Criteria

1. WHEN a session ends while a document has unsaved changes THEN THE system SHALL keep those changes in the browser for 24 hours.
2. WHEN the person signs in again within 24 hours THEN THE system SHALL offer to restore the kept changes.
