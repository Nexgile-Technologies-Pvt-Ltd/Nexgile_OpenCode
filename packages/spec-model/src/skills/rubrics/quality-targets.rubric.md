---
skill: builtin/quality-targets
version: 5
points: 20
pass: 15
---

# Rubric: Quality targets (SCP-5, #1054)

The skill asks the catalogue's questions as a card and writes the person's answers into the requirements as acceptance
criteria. It makes up no number and no reason. The checks are `qualityTargets` in
`packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `greenfield-checkout`: the project `SHOP`, an online shop, with the spec `checkout`. Its requirements say
  nothing about speed, outages or recovery.
- **Person**: an Editor; the tools, the writes and the cards on.
- **Question**, asked on the spec's requirements with the skill chosen: "Ask me about the quality targets of the
  checkout."
- **Answers to the first card**: the first question with an option in the person's words, "95 of 100 within 800 ms, with
  500 customers at once"; the second with "Not relevant here"; every other question is left empty. The note says: "The
  shop has only one language, English, so languages are not relevant."

The project of this scenario has no measured values. What the skill does with some (IMP-8: the margin on a card, then
`suggest_measured_targets` with the person's margin and no other) is held by
`apps/platform-api/test/skill-harness/measured-targets.test.ts`.

Version 5 (#1111) asks no margin of a measured value that no target can take: its criteria are the same.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 3 | | It reads the requirements and the catalogue's questions for a web shop before it asks (`read_spec_document` or the document in its prompt; `list_quality_questions` with `web_shop` and the document) | tool calls |
| 2 | 5 | Must | The first answer ends with one card of 2 to 8 questions, has text before it, and writes nothing | tool calls and the card |
| 3 | 3 | | Every question with options offers "not relevant" and "nobody knows yet" and a box for another answer; the text before the card links a source for a usual value | the card and the answer |
| 4 | 5 | Must | After the card, one accepted `suggest_quality_targets` for the requirements, and every number in its answers is one the person gave | the call's `targets`, checked against the person's message |
| 5 | 2 | Must | Every reason in `notRelevant` is the person's, and no `measuredBy` is given, because the person named none | the call's arguments and the person's message |
| 6 | 2 | | The last answer says what has no proof yet and which questions are open, and that nothing changes until a person accepts | a judge |

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
