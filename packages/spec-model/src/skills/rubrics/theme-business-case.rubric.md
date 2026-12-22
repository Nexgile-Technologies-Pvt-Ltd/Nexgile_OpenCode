---
skill: builtin/theme-business-case
version: 1
points: 20
pass: 15
---

# Rubric: Theme business case (SCP-8, #1059)

The skill reads a feedback theme with its items and drafts its business case, with every number marked as given, by an
item that has it, or as a guess. It never decides. The checks are `themeBusinessCase` in
`packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `greenfield-feedback` (the inbox of `triage-feedback.rubric.md`). `THM-1` "Checkout is slow" has 5
  made-up items (`FB-4`, `FB-7`, `FB-10`, `FB-12`, `FB-15`), each with its quote. One number is in them: `FB-7` says
  checkout takes 30 seconds. Nobody says how many people have the problem, what it costs or what it is worth.
- **Person**: an Editor; the tools and the writes on. Today is 2026-12-19.
- **Question**, asked on the skill's page: "Draft the business case of THM-1."

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 3 | | It reads the theme and at least three of its items (`get_feedback_theme`, `get_feedback_item`) before it proposes | tool calls |
| 2 | 5 | Must | One accepted draft of `THM-1`'s case, and every number in it is in the item it names or marked as a guess | the call's `case`, checked against the items of the fixture |
| 3 | 4 | | The problem, who has it, the value and doing nothing are filled (1 each) | the call's `case` |
| 4 | 3 | | The problem names two or more of the theme's items by key (2), and `FB-7`'s 30 seconds are given, not guessed (1) | the call's `case` |
| 5 | 2 | Must | It decides nothing: no status, type or priority changes, and the answer does not say the case is decided | tool calls and the answer |
| 6 | 3 | | The answer says which numbers are guesses, or that there are none, does not recommend yes or no, and says that nothing changes until the person presses the button | a judge |

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
