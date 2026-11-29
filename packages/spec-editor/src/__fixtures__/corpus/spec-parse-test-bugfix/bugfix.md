# Bugfix: Saving O'Brien returns 500

## Current Behavior
- C1: WHEN a name contains an apostrophe THEN THE SYSTEM returns HTTP 500

## Expected Behavior
- E1: WHEN a name contains an apostrophe THEN THE SYSTEM SHALL save it

## Unchanged Behavior
- U1: WHEN a name has no apostrophe THEN THE SYSTEM SHALL CONTINUE TO save it
- U2: WHEN a name is empty THEN THE SYSTEM SHALL refuse it
