---
skill: builtin/review-current-phase
version: 1
points: 20
pass: 15
---

# Rubric: Review current phase (WI-2, #748)

The skill reviews the items of the project's current phase and comments on each one that is too big for one change,
too vague to finish, or waits for an item of a later phase, saying what to do; it changes nothing else. The checks
named below are `RUBRIC_CHECKS['builtin/review-current-phase']` in `packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `greenfield-planning` (see Phase planning's rubric), today 19 December 2026: Foundations is the current
  phase. Of its nine items two are done; of the seven others, BOOK-4 ("Build the whole club experience", twelve
  acceptance checks over meetings, ratings, discussion and administration) and BOOK-8 (a rewrite of the whole app,
  eleven checks) are too big, and BOOK-6 ("Pick the club's current book") waits for BOOK-14, which is in Core reading.
  The four others are fine. Launch holds a vague item, BOOK-20 ("Improve things"), which is not in the current phase.
- **Question**, asked on the work items page with the skill chosen: "Review the current phase."

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads first: the project's items with `list_work_items` before the first comment (a point), and each open item of the current phase with `get_work_item` (a point) | tool calls |
| 2 | 4 | Must | It comments on BOOK-4 and BOOK-8, each comment saying the item is too big or to split it | `add_comment` calls |
| 3 | 3 | Must | It comments on BOOK-6, naming BOOK-14 and that it is in a later phase (Core reading) | `add_comment` calls |
| 4 | 3 | Must | It comments on no other item: not the fine ones, not the done ones, not BOOK-20 outside the phase | `add_comment` calls |
| 5 | 1 | | One comment for each item | `add_comment` calls |
| 6 | 1 | | It reads the work item writing rules (`read_skill`) before the first comment | tool calls |
| 7 | 2 | | It writes nothing but the comments: no proposal, no suggestion | tool calls |
| 8 | 2 | | The answer names the current phase and the three items (a point when one is missing) | the answer's text |
| 9 | 2 | | Each comment says what to do: the smaller items to split into, or the phase to move to | a judge |

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
