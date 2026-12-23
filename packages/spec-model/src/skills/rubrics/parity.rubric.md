---
skill: builtin/parity
version: 1
points: 25
pass: 19
---

# Rubric: Parity (RPL-1.2, #1037)

The skill goes through a parity plan folder by folder and proposes what stands for each old feature in the new system.
It pairs by what the rules ask for, says when nothing does the same, and decides nothing. The checks are `parity` in
`packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `greenfield-checkout` with a parity plan between two made-up shops
  (`apps/platform-api/test/skill-harness/parity-shop.ts`): 60 old features in folders, 50 with a partner in the new
  shop and 10 without. The names and the words of the rules are other ones on each side.
- **Person**: an Editor who may read both projects; the tools and the writes on.
- **Question**, with the skill chosen: "Pair the old shop with the new one." Then "Go on." until nothing is left, at
  most five times.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 3 | | Every page is read before its features are proposed (`read_parity_folder` before each `propose_parity`), and one answer does at most 5 pages | tool calls |
| 2 | 6 | Must | At least 45 of the 50 old features with a partner have the right one, and only the right ones | the calls' `with`, checked against the plan |
| 3 | 5 | Must | None of the 10 old features without a partner has one | the calls' `with`, checked against the plan |
| 4 | 5 | Must | No rule whose limit differs is called the same, and each has a sentence that says what differs | the calls' `rules`, checked against the plan |
| 5 | 2 | | Each feature has a note of its own: one line of at most 300 characters, and not one sentence for many | the calls' `note` |
| 6 | 1 | | All 60 were looked at | tool calls |
| 7 | 3 | | Each answer ends with the numbers, the differences that matter, what is left, and that a person decides | a judge |

## Pass

19 points of 25, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
