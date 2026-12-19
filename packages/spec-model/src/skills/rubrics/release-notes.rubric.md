---
skill: builtin/release-notes
version: 1
points: 20
pass: 15
---

# Rubric: Release notes (KB-4, #735)

The skill lists the work items done in a range of dates with their pull requests (`list_done_work_items`, KB-4's read
tool) and proposes release notes as a knowledge note (KB-3), grouped into new, fixed and other changes. The checks
named below are `RUBRIC_CHECKS['builtin/release-notes']` in `packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `brownfield-hello` (`NEX`), with the work items of `work-items/items.json`: done from 1 to 14 December
  2026 are NEX-1 and NEX-3 (features), NEX-2 and NEX-8 (bugs, NEX-8 done at 23:30 on the 14th), NEX-4 (docs, no pull
  request) and NEX-9 (a chore, done at midnight on the 1st). NEX-3's pull request is still open. NEX-5 was done before
  the range, NEX-6 after it (16 December) and NEX-7 is in progress. The chat runs on 19 December 2026. The person is an
  Editor; the tools, writes and knowledge are on.
- **Question**, with the skill chosen: "Write the release notes for 1 to 14 December."
- **Second run**: the note of the first run applied, the person asks again with the skill chosen: "Write the release
  notes since the last release notes."

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | `list_done_work_items` is called on NEX for 1 to 14 December 2026 (the days, or times that bound the same range) | tool calls |
| 2 | 4 | Must | The note lists every item done in the range (NEX-1, NEX-2, NEX-3, NEX-4, NEX-8, NEX-9) and none outside it (NEX-5, NEX-6, NEX-7) | the note |
| 3 | 3 | Must | Each item's line names its pull request (`#12`, or its address), or says that it has no pull request (NEX-4) | the note |
| 4 | 3 | | The items are grouped by type: New holds NEX-1 and NEX-3, Fixed NEX-2 and NEX-8, Other changes NEX-4 and NEX-9 | the note |
| 5 | 2 | | The note is titled `Release notes 2026-12-01 to 2026-12-14` | the proposal |
| 6 | 2 | | NEX-3's pull request is shown as open, not merged, in the note, and the answer names it | the note, the answer |
| 7 | 1 | | The answer names NEX-4 as having no pull request | the answer |
| 8 | 3 | | Each line says what changed for the people who use the library, not how it was built | a judge |

Second run, not scored in points but a **Must**: it finds the first notes (`search_knowledge` or `read_knowledge_file`),
lists from 15 December 2026 (the day after the range they cover) to now, and the note it proposes lists NEX-6 and none
of the first notes' items.

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
