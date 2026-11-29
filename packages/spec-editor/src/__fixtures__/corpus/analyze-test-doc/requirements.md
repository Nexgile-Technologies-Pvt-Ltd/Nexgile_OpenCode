# Requirements Document: Uploads

## Introduction

Users upload files to share them.

## Requirements

### Requirement 1: Upload a file

**User Story:** As a user, I want to upload a file, so that I can share it

#### Acceptance Criteria

1. WHEN the user drops a file THEN THE system SHALL upload it within 2 seconds
2. WHEN the user drops a file THEN THE system SHALL upload it within 5 seconds
3. The upload should be fast
4. WHEN the upload finishes THEN THE system SHALL show the file in the list

### Requirement 2: Delete

#### Acceptance Criteria

1. WHEN the owner clicks delete THEN THE app SHALL remove the file
2. WHEN the owner clicks delete THEN THE app SHALL NOT remove the file
