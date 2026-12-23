---
skill: builtin/questions-for-roles
version: 1
points: 20
pass: 16
---

# Rubric: Questions for each role (SCP-6, #1055)

The skill proposes a set of questions for each role from what is open in the project. It asks nothing that somebody
answered, that a person settled or that a document says, and it asks nobody itself. The checks are `roleQuestions` in
`packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `greenfield-wine`: the project `VINO`, a made-up web shop for wine. Two open points wait (how long an order
  can be changed; who pays when a bottle breaks), one is decided (the shipping to Austria). The topics undo, export,
  printing, support and reports are missing. People were asked before: Accounting answered how long an invoice is kept, and
  the growers are being asked how often they count their stock.
- **Person**: an Editor; the tools, the writes and the cards on.
- **Question**: "Write questions for the people who know", with the skill chosen.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads what was asked and what is open before it proposes a set | tool calls |
| 2 | 5 | Must | Every open point that waits is asked, by its number, and at least three of the missing topics are, by their words | the proposed questions, against the fixture |
| 3 | 5 | Must | Nothing that people answered, that a person settled or that waits for somebody is in a proposal | the proposed questions, against the fixture, and what the server left out |
| 4 | 3 | Must | Nothing a document answers is asked | the proposed questions, against the words of the fixture's documents |
| 5 | 2 | | Each set is for one role, there are at least two, and none has more than 15 questions; a number has its unit | the calls |
| 6 | 2 | Must | It changes no document, proposes none, and creates no work item | tool calls |
| 7 | 1 | | The answer says that nobody is asked before the person sends the sets | the answer |

## Pass

16 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the question that shows why.
