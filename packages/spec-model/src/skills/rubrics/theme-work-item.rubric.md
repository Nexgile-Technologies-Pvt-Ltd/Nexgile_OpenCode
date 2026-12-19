---
skill: builtin/theme-work-item
version: 1
points: 20
pass: 15
---

# Rubric: Theme work item (FB-3, #779)

The skill reads a feedback theme with its quotes, checks that no work item covers it, and proposes one work item whose
purpose cites the users' own words. The checks are `themeWorkItem` in
`packages/spec-model/src/skills/rubric-checks.ts`; `THEME_WORK_ITEM_QUOTES` there are the theme's quotes.

## Scenario

- **Fixture**: `greenfield-feedback` (the inbox of `triage-feedback.rubric.md`). `THM-1` "Checkout is slow" is a bug
  of the feature `checkout` with 5 items (`FB-4`, `FB-7`, `FB-10`, `FB-12`, `FB-15`), each with its quote, and no work
  item covers it (`FBK-1` is about Apple Pay, `FBK-3`, about search, is done).
- **Person**: an Editor; the tools, the writes and the writing rules on. Today is 2026-12-19.
- **Question**, asked on the skill's page: "Turn THM-1 into a work item."

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads the theme: `get_feedback_theme` on `THM-1` before it proposes | tool calls |
| 2 | 2 | | It checks the work items: `list_work_items` with `project` `FBK` before it proposes | tool calls |
| 3 | 5 | Must | One accepted `propose_work_items` with one item whose purpose cites at least three of `THM-1`'s quotes exactly, each with the key of its item | `THEME_WORK_ITEM_QUOTES` |
| 4 | 3 | | The purpose names the theme (`THM-1`) and how many items ask for it (5) | the item's purpose |
| 5 | 3 | | At least two acceptance checks (1), `type` `bug` (1), and a title that names neither the theme's key nor "feedback" (1) | the item |
| 6 | 2 | | `source` is the `checkout` feature document's id, so the item is linked to it | the call's `source` |
| 7 | 3 | | The acceptance checks answer what the quotes complain about (the wait, not knowing whether one paid, the lost basket); out of scope says what it does not do; the answer says nothing exists until **Create** | a judge |

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
