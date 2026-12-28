# Requirements Document: Order export

## Introduction

The owner gives the orders of a month to the tax adviser as a file.

## Requirements

### Requirement 1: Export a month

**User Story:** As the owner, I want the orders of a month as a file, so that I do not type them for the tax adviser.

#### Acceptance Criteria

1. WHEN the owner exports a month THEN the shop SHALL make a CSV file with one line for each item of each order.
2. WHEN the file is ready THEN the shop SHALL email the owner a link to it that works for 7 days.
3. WHEN somebody who is not the owner opens the link THEN the shop SHALL refuse it.
