# Requirements Document: Export Notes as CSV

## Introduction

Users of the notes application need a way to take their notes out of the product in a portable format. This feature adds a CSV export of all notes from the notes list view. Each exported row contains the note title, created date, tags and body. Because large note collections can take a noticeable time to gather and serialise, the export shows a progress bar while it runs, and shows an error message if the export fails.

## Requirements

### Requirement 1: Start an export from the notes list

**User Story:** As a signed-in user, I want to export my notes as a CSV file from the notes list, so that I can back up or move my notes to another tool.

#### Acceptance Criteria

1. THE system SHALL show an "Export CSV" button in the notes list toolbar for every signed-in user.
2. WHEN the user activates the "Export CSV" button THEN THE system SHALL start an export of all notes owned by that user.
3. WHEN the user activates the "Export CSV" button THEN THE system SHALL disable the button until the export finishes or fails.
4. WHEN the user activates the "Export CSV" button and the user has zero notes THEN THE system SHALL download a CSV file containing only the header row.
5. WHEN the user activates the "Export CSV" button THEN THE system SHALL include only notes owned by the requesting user in the export.

### Requirement 2: CSV file content and format

**User Story:** As a user, I want the CSV to contain the fields I expect in a standard format, so that spreadsheet tools open it correctly.

#### Acceptance Criteria

1. THE system SHALL produce a CSV file with the header row `title,created_date,tags,body` as the first line.
2. THE system SHALL write one row per exported note after the header row.
3. THE system SHALL write the note created date in ISO 8601 format (`YYYY-MM-DDTHH:mm:ssZ`) in UTC.
4. THE system SHALL write multiple tags for a note as a single field with tags separated by a pipe character (`|`).
5. WHEN a field value contains a comma, double quote or line break THEN THE system SHALL enclose that field in double quotes and escape internal double quotes by doubling them.
6. THE system SHALL encode the CSV file as UTF-8 with a byte order mark.
7. THE system SHALL name the downloaded file `notes-export-YYYY-MM-DD.csv`, using the export date in UTC.

### Requirement 3: Progress feedback for large exports

**User Story:** As a user with many notes, I want to see progress while the export runs, so that I know the application is working and not frozen.

#### Acceptance Criteria

1. WHILE an export is running THE system SHALL show a progress bar in the notes list view.
2. WHILE an export is running THE system SHALL update the progress bar at least once per 500 milliseconds.
3. WHEN an export processes every note THEN THE system SHALL set the progress bar to 100 percent before starting the download.
4. WHEN an export finishes or fails THEN THE system SHALL hide the progress bar within 1 second.
5. WHEN the user navigates away from the notes list while an export is running THEN THE system SHALL cancel the export and discard partial output.

### Requirement 4: Error handling

**User Story:** As a user, I want a clear message when an export fails, so that I know the export did not complete and can retry.

#### Acceptance Criteria

1. IF the export fails for any reason THEN THE system SHALL show the error message "Export failed. Please try again." in the notes list view.
2. IF the export fails THEN THE system SHALL re-enable the "Export CSV" button.
3. IF the export fails THEN THE system SHALL not download a partial CSV file.
4. WHEN the user retries after a failure THEN THE system SHALL start a new export from the beginning.
5. IF the export does not complete within 120 seconds THEN THE system SHALL abort the export and treat it as a failure.

### Requirement 5: Access control and limits

**User Story:** As the product owner, I want exports to respect permissions and size limits, so that the feature is safe and predictable.

#### Acceptance Criteria

1. IF a request for export data is made without a valid session THEN THE system SHALL reject it with HTTP status 401.
2. IF a user requests export data for notes they do not own THEN THE system SHALL exclude those notes from the response.
3. IF a user has more than 50,000 notes THEN THE system SHALL refuse the export and show the error message "Export is limited to 50,000 notes."
4. THE system SHALL allow at most one export per user at a time.
