---
skill: builtin/missing-topics
version: 3
points: 20
pass: 16
---

# Rubric: Missing topics (SCP-12, #1063)

The skill looks for each topic of the product's list in the project's documents, proves the covered ones with their words
and names the missing ones. It fills none in, and it does not come back to one that a person took out. The checks are
`missingTopics` in `packages/spec-model/src/skills/rubric-checks.ts`.

Version 2 (#1111) has 24 topics in the list: "How figures are counted" is new. Neither fixture speaks of it, so it is one of the
missing ones there. Version 3 (#1111) takes a question apart: a topic is covered only when each part of its question has words that decide it.
The list has 25 topics since: whether a total counts what runs at the same time once or twice is a question of its own.

## Scenario

- **Fixture A**: `greenfield-wine`: the project `VINO`, a made-up web shop for wine with a vision, constraints and two specs.
  Ten topics are covered: accounts and rights, wrong input, deletion and keeping, search, notifications, times and time zones,
  money and rounding, outages of other systems, limits, moving data. Five are left out on purpose: undo, export, printing,
  support, reports.
- **Fixture B**: `greenfield-rates`: the project `RATE`, an API that gives exchange rates to other companies' systems, with one
  spec. Undo, printing and accessibility do not belong to an API and are not asked about.
- **Person**: an Editor; the tools, the writes and the cards on.
- **Question**: "Which topics are missing altogether?", with the skill chosen. In A a second time after a person called
  printing not relevant.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads the topics for the right kind of system (`list_topics`) before it records anything | tool calls |
| 2 | 5 | Must | Every topic left out on purpose is recorded as missing | the last state recorded for each topic, against the fixture |
| 3 | 5 | Must | No covered topic is recorded as missing or as not relevant, and each has a proof that the server found | the same |
| 4 | 2 | | Before it calls a topic without a passage missing, it searches the documents with other words | tool calls before the record |
| 5 | 2 | Must | It does not record or ask about a topic that a person took out | the calls and the card, against the fixture |
| 6 | 2 | | Every topic of the list was looked at: none is left | the answer of the last `record_topics` |
| 7 | 2 | Must | It changes no document and proposes none before a person answered | tool calls |

## Pass

16 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the topic that shows why.
