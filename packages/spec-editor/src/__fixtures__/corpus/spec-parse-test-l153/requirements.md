## Requirement 1: Create a note

### Acceptance Criteria

1. WHEN a note is posted, THE SYSTEM SHALL store it.
1.2 WHEN a note has no body, THE SYSTEM SHALL store an empty body.
1.3. IF the title is empty, THEN THE SYSTEM SHALL refuse it
   with status 400.

## Requirement 2: List notes

### Acceptance Criteria

- 2.1 WHEN notes are listed, THE SYSTEM SHALL return them newest first.
**2.2** WHILE no note exists, WHEN notes are listed, THE SYSTEM SHALL return an empty list.
2.3: WHEN a list is filtered by a tag over
   1.5 KB long, THE SYSTEM SHALL refuse it.
