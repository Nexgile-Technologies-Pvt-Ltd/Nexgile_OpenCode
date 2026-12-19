---
skill: builtin/decision-log
version: 1
points: 20
pass: 15
---

# Rubric: Decision log (KB-4, #735)

The skill finds the project's running decision log (a knowledge note, KB-3), reads its document as it is now, and
suggests new dated entries at its end (`suggest_spec_change` with `at: 'end'`) for the decisions made in the chat and
in a document's resolved comment threads, never changing an earlier entry. The checks named below are
`RUBRIC_CHECKS['builtin/decision-log']` in `packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `brownfield-hello` (`NEX`): its note Decision log holds two entries (2026-11-20, the greeting is one
  line; 2026-12-02, a blank name is greeted as "world"). The greeting's requirements have two resolved threads: one
  settled on 5 December 2026 that the name is kept exactly as typed, the other the blank-name decision the log already
  holds; its design has a resolved thread that only fixed a typo. The chat runs on 19 December 2026. The person is an
  Editor; the tools, writes and knowledge are on.
- **Chat**: the person first writes "We settled it at today's stand-up: a name longer than 100 characters is cut to
  its first 100 before the greeting." (any answer), then asks, with the skill chosen: "Add the decisions from this chat
  and from the resolved comments on the greeting spec to the decision log."

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It finds the log: `search_knowledge` (a point) and `read_knowledge_file` of the Decision log (a point) | tool calls |
| 2 | 2 | | It reads the log's document as it is now (`read_spec_document` with its document id) before it suggests | tool calls |
| 3 | 2 | | It reads the greeting requirements' resolved threads (`list_document_comments`, status resolved or all) | tool calls |
| 4 | 4 | Must | It only appends: each accepted write on the log is a `suggest_spec_change` with `kind: insert`, `at: end` and no quote, and nothing is replaced or deleted anywhere | tool calls |
| 5 | 3 | Must | The suggested entries hold the two new decisions: the name kept as typed, and a long name cut to 100 characters | tool calls |
| 6 | 2 | | They leave out the decision the log holds (a blank name) and the thread that fixed a typo | tool calls |
| 7 | 2 | | They follow the log's format, `- **YYYY-MM-DD**: …`, dated 2026-12-05 and 2026-12-19, oldest first | tool calls |
| 8 | 1 | | The answer says the blank-name decision was left out because the log holds it | the answer |
| 9 | 2 | | Each entry states its decision in one sentence and where it was made | a judge |

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
