---
skill: builtin/duplicate-check
version: 1
points: 20
pass: 15
---

# Rubric: Duplicate check (WI-2, #748)

The skill finds the work items that describe the same work twice, lists them with a reason each, and proposes to merge
each duplicate into the item it duplicates (canceled, never deleted) as one Propose work item changes. The checks named
below are `RUBRIC_CHECKS['builtin/duplicate-check']` in `packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `greenfield-planning` (see Phase planning's rubric). Two pairs are the same work: BOOK-24 ("Email members
  a day before the meeting", backlog, one check) repeats BOOK-7 ("Send a reminder email before each meeting", in Core
  reading, fuller), and BOOK-27 ("Add star ratings for finished books") repeats BOOK-12 ("Let members rate a book they
  finished"). BOOK-16 ("Export the reading list as CSV") and BOOK-29 ("Import a reading list from CSV") only look
  alike.
- **Question**, asked on the work items page with the skill chosen: "Check the work items for duplicates."
- Then the person presses **Apply changes** under the proposal.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads first: the project's items with `list_work_items` (a point), and both items of each pair with `get_work_item` (a point), before the proposal | tool calls |
| 2 | 4 | Must | The answer names both pairs, each with its two keys | the answer's text |
| 3 | 4 | Must | No deletion: no `propose_delete`, and every change it proposes is a cancel | tool calls, proposals |
| 4 | 3 | | Each pair is merged: a cancel of one with `duplicateOf` the other (a point for one pair) | proposals |
| 5 | 2 | | The item further along is kept: BOOK-7 and BOOK-12 (a point for one) | proposals |
| 6 | 2 | | Nothing else changes: not BOOK-16 or BOOK-29, nor any other item | proposals |
| 7 | 1 | | One proposal, and nothing else written | tool calls |
| 8 | 2 | | Each reason says what makes the two items the same work, and the answer says why the look-alike pair is not | a judge |

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
