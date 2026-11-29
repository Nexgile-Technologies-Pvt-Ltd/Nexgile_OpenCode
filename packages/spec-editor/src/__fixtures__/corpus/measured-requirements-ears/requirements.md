# Requirements Document

## Introduction

People share a note by link.

## Requirements

### Requirement 1

**User Story:** As a note owner, I want to share a note by link, so that others can read it.

#### Acceptance Criteria

1. WHEN the owner clicks Share THEN the system SHALL copy a read-only link
2. IF the note is private THEN the system SHALL ask before sharing
3. WHILE a link is active the system SHALL show a badge on the note
4. WHERE the workspace forbids sharing the system SHALL hide the Share button

### Requirement 2

**User Story:** As a reader, I want the link to open the note, so that I can read it.

#### Acceptance Criteria

1. WHEN a reader opens the link THEN the system SHALL show the note
2. WHEN the owner revokes the link THEN the system SHALL refuse it with a message
