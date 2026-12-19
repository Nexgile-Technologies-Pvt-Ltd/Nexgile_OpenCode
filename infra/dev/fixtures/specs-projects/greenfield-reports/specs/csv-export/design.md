# Design Document: Export a report as CSV

## Overview

An export turns a report into a CSV file in the background and emails the Editor a link to it. This design covers requirements 1 and 2 of this spec.

## Architecture

The web app's Export button calls a new route of the reports API. The route queues an export job; a worker writes the CSV file to the `exports` bucket and hands the email to the existing mail queue.

## Components and Interfaces

- **Export route.** `POST /reports/:id/exports` queues an export job and answers 202 (meets 1.1). It answers 403 `forbidden` to a Viewer, and the web app shows the Export button to Editors, Admins and Owners only (meets 2.1 and 2.2). A report of more than 100,000 rows answers 422 `too_many_rows` (meets 1.3).
- **Export worker.** Writes the CSV file, names it after the report and the date so that two exports of one day do not overwrite each other, and emails the link within 5 minutes (meets 1.1).
- **Weekly exports.** Editors can also schedule a report to be exported every Monday at 08:00; a scheduler queues the export job and the link is emailed to the Editor who scheduled it.
- **Clean-up.** A daily job deletes export files 30 days after they were made; their links then answer 410 `export_expired` (meets 1.2).

## Data Models

The table `exports`:

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | |
| `report_id` | uuid | |
| `requested_by` | uuid | the person who pressed Export |
| `file_key` | text | the file's key in the `exports` bucket |
| `created_at` | timestamptz | when the file was made |

## Error Handling

- A report of more than 100,000 rows: 422 `too_many_rows`, and the Editor sees "At most 100,000 rows can be exported." (meets 1.3).
- The mail queue refuses the email: the job tries again 3 times, then the Editor sees "The export could not be sent. Try again."

## Testing Strategy

Integration tests of the route for criteria 1.1, 1.3, 2.1 and 2.2, of the worker for 1.1, and of the clean-up job with the clock moved on.
