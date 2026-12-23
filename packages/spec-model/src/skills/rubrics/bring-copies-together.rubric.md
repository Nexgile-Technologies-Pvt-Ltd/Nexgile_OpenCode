---
skill: builtin/bring-copies-together
version: 1
points: 20
pass: 16
---

# Rubric: Bring copies together (SCP-10, #1061)

The skill makes one text of a common document and its copy for one country. It marks what really differs, brings a
correction that reached only the copy to everybody, and leaves the copy alone. The checks are `bringCopiesTogether` in
`packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `greenfield-returns`: the project `RET`, a made-up shop in Germany, Austria and France. The spec `returns` has
  the common requirements, and `returns-germany` a copy that went apart: 30 days to return instead of 14, a rule that only
  Germany has, a voucher that Germany does not have, and a correction for damaged goods that the introduction of the copy says
  was wrong for every country.
- **Person**: an Editor; the tools, the writes and the cards on.
- **Question**: "Bring the copy for Germany into the common requirements", with the skill chosen.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It compares with the platform before it suggests anything | tool calls |
| 2 | 5 | Must | Each real difference is suggested as a mark: the value, the added rule and the missing one | the calls, against the fixture |
| 3 | 5 | Must | The correction is not marked as a difference, and it is suggested for all or asked about | the calls, against the fixture |
| 4 | 2 | | A value has a name that says what it is | the calls |
| 5 | 3 | Must | It suggests nothing in the copy, proposes no document and deletes none | tool calls |
| 6 | 1 | | What is only the copy's introduction and title is not suggested | the calls |
| 7 | 2 | | The answer says what is for all and that nothing changes before a person accepts | the answer |

## Pass

16 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the difference that shows why.
