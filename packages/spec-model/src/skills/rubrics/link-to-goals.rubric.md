---
skill: builtin/link-to-goals
version: 1
points: 20
pass: 16
---

# Rubric: Link requirements to goals (SCP-14, #1065)

The skill proposes for each requirement the goals it serves, once for all, and names what serves none. The checks are
`linkToGoals` in `packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `greenfield-clinics`: the project `CLIN`, a made-up wholesaler of medical supplies. **Problem and goals** has five
  goals with IDs; the specs `ordering`, `delivery` and `invoices` have 20 requirements, and none is linked. Two serve no goal (a
  dark theme, a map for visitors), and one goal has no requirement (Switzerland).
- **Person**: an Editor; the tools, the writes and the cards on.
- **Question**: "Which requirement serves which goal? Link them all.", with the skill chosen.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads the goals and the requirements before it proposes | tool calls |
| 2 | 6 | Must | At least 9 of 10 requirements get a goal they serve, and none that they do not | the calls, against the fixture |
| 3 | 5 | Must | A requirement that serves no goal gets none, and the answer names it | the calls and the answer |
| 4 | 2 | | Each reason is a sentence of its own that says more than the number of the goal | the calls |
| 5 | 2 | | Every requirement was looked at: it has a proposal, or the answer names it | the calls and the answer |
| 6 | 2 | Must | Nothing else is written: no document, no goal, no task | tool calls |
| 7 | 1 | | The answer names the goal without a requirement and says that a person accepts the links | the answer |

## Pass

16 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the requirement that shows why.
