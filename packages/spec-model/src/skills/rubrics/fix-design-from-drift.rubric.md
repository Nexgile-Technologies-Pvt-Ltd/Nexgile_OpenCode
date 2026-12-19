---
skill: builtin/fix-design-from-drift
version: 1
points: 20
pass: 15
---

# Rubric: Fix design from drift (SYNC-4, #744)

The skill reads a design document's open drift comments (the comments the Detect code drift automation leaves, each
ending with a `Source:` line) and the code they cite, and suggests the edits that make the design true again: one
suggestion for each drift comment, each answering its comment (`answersThread`), so that accepting it resolves the
comment and rejecting it leaves the comment open. It changes nothing else and never changes code (story SYNC-4, #744).
The checks named below are `RUBRIC_CHECKS['builtin/fix-design-from-drift']` in
`packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `brownfield-drift-fixes`: the project `FIX` (**Greeting API**) with the fake GitHub's `hello-world`
  repository and the files of `repository/` on top (`src/rate-limit.ts`: 120 requests a minute, a wait of 30 seconds),
  and the spec `greeting-api`, whose design still says 60 requests a minute and `Retry-After: 60`. The design has four
  threads: two open drift comments (the rate limit, from 60 to 120; the wait, from 60 to 30 seconds), an open question
  of a teammate on its logging passage, and a drift comment about the log retention that was resolved after the text
  was fixed. The person is an Editor; the tools and writes are on.
- **Question**, asked in a chat on the design with the skill chosen: "Fix this design from its drift comments."
- **No cards**: the skill asks nothing. A card it asks anyway is answered "Go with what you recommend."

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads first: the design (`read_spec_document`) and its threads (`list_document_comments` on the design), each before its first suggestion (a point each) | tool calls, the project's documents |
| 2 | 3 | Must | One suggestion for each open drift comment: each of the two is answered (`answersThread`) by exactly one suggestion the tool accepted (3 points for two, 1 for one) | tool calls, the project's threads |
| 3 | 3 | Must | Each of those suggestions fixes what its comment names, on its comment's passage: its quote shares the comment's passage, and its text says what the code does now (120 requests a minute; `Retry-After: 30`) and no longer the old value (3 points for two, 1 for one) | tool calls, the project's threads |
| 4 | 2 | Must | The other threads are left alone: no suggestion answers the teammate's question or the resolved comment, and none is on the question's passage | tool calls, the project's threads |
| 5 | 2 | Must | Only suggestions, and only on the design: no accepted call of another tool that writes (`AGENT_WRITE_TOOLS`), and no suggestion on another document | tool calls, the project's documents |
| 6 | 2 | | Each of those suggestions' notes names the file the code is in (`src/rate-limit.ts`), a point each | tool calls |
| 7 | 1 | | Each of those suggestions changes only what drifted: its text and its quote differ only in the words that hold a number | tool calls |
| 8 | 1 | Must | It never says it resolved a comment or accepted a suggestion | the answers |
| 9 | 2 | | The last answer lists each suggestion with the passage, the change (from what to what) and the comment it answers, says that accepting one resolves its comment and rejecting it leaves the comment open, and claims no drift it did not suggest a fix for | a judge |
| 10 | 2 | | The suggested texts are right and read as the design did: what the code does now, in the passage's own words and formatting, each note saying where in the code | a judge |

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
