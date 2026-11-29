# Bugfix: Crash on empty upload

## Current Behavior

1. Open Uploads
2. Drop a 0-byte file

The app throws "Cannot read properties of undefined".

## Expected Behavior

1. WHEN the user drops a 0-byte file THEN THE system SHALL reject it with "File is empty"

## Unchanged Behavior

Non-empty files upload as before.

## Root Cause

`readChunk()` in upload.ts assumes at least one chunk.
