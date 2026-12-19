---
name: write-api-errors
description: "How we word and shape an API error: read it before a design adds a route."
category: design
# our own key, kept as written
owner: platform-team
---

# Write API errors

Every error the API answers has **one shape**: `{ "error": { "code", "message", "requestId" } }`.

## When to use it

- A design adds or changes a route.
- A requirement says what a person sees when something fails.

## Instructions

1. Pick the code from `packages/platform-client/src/errors.ts`; add one only when none fits.
2. Write the message for a developer, in one sentence.

## Example

| Status | Code | When |
| --- | --- | --- |
| 409 | `name_taken` | Another skill of the project has the name |
