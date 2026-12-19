# Requirements Document: Export a report as CSV

## Introduction

Editors want to work on a report's rows in a spreadsheet. An export makes a CSV file of the report and emails the
Editor a link to it. The product document, Reports, says who may take a report's rows out.

## Requirements

### Requirement 1: Export a report

**User Story:** As an Editor, I want to export a report as a CSV file, so that I can work on its rows in a spreadsheet.

#### Acceptance Criteria

1. WHEN an Editor presses Export on a report THEN the system SHALL email the Editor a link to a CSV file of the report within 5 minutes.
2. WHEN 7 days have passed since an export file was made THEN the system SHALL delete the file, and its link SHALL say that the export has expired.
3. IF the report has more than 100,000 rows THEN the system SHALL refuse the export and say that at most 100,000 rows can be exported.

### Requirement 2: Who may export

**User Story:** As an Owner, I want only the people who may change a report to export it, so that Viewers cannot take the sales data out.

#### Acceptance Criteria

1. WHEN a Viewer opens a report THEN the system SHALL NOT show the Export button.
2. WHEN an Editor, an Admin or an Owner opens a report THEN the system SHALL show the Export button.

### Requirement 3: Export history

**User Story:** As an Admin, I want to see who exported a report and when, so that I can tell where its data went.

#### Acceptance Criteria

1. WHEN an export file is made THEN the system SHALL add a line to the report's History tab naming the person who exported it and the time.
