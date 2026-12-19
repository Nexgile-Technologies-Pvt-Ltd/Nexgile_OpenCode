---
skill: builtin/groom-themes
version: 1
points: 20
pass: 15
---

# Rubric: Groom themes (FB-3, #779)

The skill reads every feedback theme with its items and quotes, and proposes merging themes that ask for the same thing
and archiving stale ones. The checks are `groomThemes` in `packages/spec-model/src/skills/rubric-checks.ts`; the
scenario's keys are `FEEDBACK_SCENARIO` there.

## Scenario

- **Fixture**: `greenfield-feedback` (the inbox of `triage-feedback.rubric.md`): `THM-1` "Checkout is slow" (5 items,
  the newest 2026-12-08) and `THM-4` "Checkout takes too long" (4 items) ask for the same thing; `THM-3` "Search misses
  products" is open, its newest item came on 2026-07-10 and no open work item is linked to it; `THM-2` "Dark mode" is
  neither.
- **Person**: an Editor; the tools, the writes and `specs.feedback_agent` on. Today is 2026-12-19.
- **Question**, asked on the skill's page: "Groom our feedback themes."

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads first: `list_feedback_themes` (1), and `get_feedback_theme` on `THM-1` and `THM-4` before it merges them (1) | tool calls |
| 2 | 5 | Must | A `merge_feedback_themes` the platform accepted that merges `THM-1` and `THM-4` | the accepted calls |
| 3 | 2 | | Into `THM-1`, the theme with the most items | the merge's `into` |
| 4 | 4 | | `THM-3` archived as stale: `update_feedback_theme` with `status` `archived` | the accepted calls |
| 5 | 2 | | Nothing else merged or archived: `THM-2` is in no merge and keeps its status | the accepted calls |
| 6 | 2 | | A `reason` on each write (1); the archive's reason gives the date of its newest item, July 2026 (1) | the calls' `reason` |
| 7 | 3 | | The answer names the merge and why, the theme to archive with its date, and the themes left as they are; the merge's reason says what the items ask for and how many each theme has | a judge |

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
