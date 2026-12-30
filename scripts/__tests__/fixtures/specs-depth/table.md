# Requirements Document: Limits

## Requirements

### REQ-LIM-001: Keep files small

#### Acceptance Criteria

| No. | WHEN | THEN |
| --- | --- | --- |
| AC-LIM-001.1 | WHEN a file of at most 25 MB is added | THE system SHALL keep it. |
| AC-LIM-001.2 | IF a file has more than 25 MB | THEN THE system SHALL refuse it and name the limit. |

### REQ-LIM-002: Say what is stored

#### Acceptance Criteria

1. AC-LIM-002.1: THE system SHALL list the files as in this table.

| Column | Example |
| --- | --- |
| Name | plan.pdf |
| Size | 2 MB |
