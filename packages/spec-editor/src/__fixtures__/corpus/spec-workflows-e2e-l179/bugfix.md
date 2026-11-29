# Bugfix Document: Export crashes on empty notes

## Summary

Exporting an empty note crashes the app.

## Current Behaviour

### Steps to Reproduce

1. Create an empty note
2. Choose Export > Markdown

The app throws "Cannot read properties of undefined (reading 'blocks')".

## Expected Behaviour

1. WHEN the user exports an empty note THEN THE system SHALL write an empty Markdown file

## Unchanged Behaviour

Notes with content export exactly as before.

## Root Cause

`exportNote()` in export.ts reads `note.body.blocks` without checking that `body` exists (high confidence).
