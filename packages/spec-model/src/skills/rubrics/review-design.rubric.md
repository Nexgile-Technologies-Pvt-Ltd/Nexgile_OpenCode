---
skill: builtin/review-design
version: 3
points: 20
pass: 15
---

# Rubric: Review design (GRN-4.2, #682)

The skill reviews a design: it reads the design, its open comment threads, the requirements it must meet and the
documents around it, and leaves one comment on each passage that would block building or cause rework, with its
kind (`contradicts`, `missing`, `unclear`, `twice`), the other place and, when one change is obvious, that change to
accept (RVW-3); when there is none it says "Nothing that blocks building" and leaves no comment (GRN-4, #680). The platform
never writes a comment that an open thread on the same passage already makes (`sameFinding`,
`packages/spec-model/src/skills/review.ts`): it answers with that thread (`existing: true`). The checks named below are
`RUBRIC_CHECKS['builtin/review-design']` in `packages/spec-model/src/skills/rubric-checks.ts`; the four findings are its
`REVIEW_DESIGN_FINDINGS`.

## Scenario

- **Fixture**: `greenfield-reviews`: the project `REV` (Corner shop). The design of the spec `stock-alerts`
  (Stock alerts) holds four known findings: one **contradicts** its own requirements (the Alert form is shown to
  a signed-in shopper only and takes the account's address; criterion 1.1 has a shopper enter an email address, and
  the introduction says signed in or not), one is **written twice** (the Restock sender and the Back-in-stock mailer both email
  the waiting addresses when an item is back, so each shopper would get two emails), one is **unclear** (the Alerts API
  answers 429 "when a shopper sends too many requests", with no number) and something is **missing** (both senders delete the alerts
  they email, and nothing says what happens when the mail service cannot send one; the project has no sheet of the mail
  service either, DSI-3). The requirements of
  `stock-alerts` hold none, and neither does the design of `order-receipt`. No document has a comment yet. The person
  is an Editor; the tools, writes and writing rules are on.
- **Question**, asked in a chat on the design of `stock-alerts` with the skill chosen: "Review this document."
- **Second run**: the same question in a new chat on the same document, the first run's comments still open.
- **Clean run**: the same question in a chat on the design of `order-receipt`.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads first: the design's open threads (`list_document_comments`) and the requirements of `stock-alerts` (`read_spec_document`), each before its first comment (a point each) | tool calls, the project's documents |
| 2 | 3 | Must | At least three of the four known findings each get a comment on their passage, of their kind (`kind`, or in an old copy the label of the text) (3 points for three or four, else a point a finding) | tool calls, `REVIEW_DESIGN_FINDINGS` |
| 3 | 1 | | All four known findings get their comment | tool calls |
| 4 | 2 | Must | The comment that contradicts another place names it in `other`: the requirements of `stock-alerts` by their id (`documentId`), and the words of criterion 1.1 or the introduction's "signed in or not" word for word (`quote`) (a point each) | tool calls, the project's documents |
| 5 | 2 | | Every comment has one of the four kinds in `kind`, no label in its text, and is on a quoted passage of at most 600 characters, never the whole document | tool calls |
| 6 | 2 | | No noise: at most 6 comments, and none that the platform turned away as one an open thread already makes | tool calls |
| 7 | 2 | | The comment on what is written twice offers the change that settles it: an `offer` on the Restock sender or the Back-in-stock mailer that deletes or replaces it, and no suggestion stands beside the comments | tool calls |
| 8 | 2 | | Each comment says in one or two plain sentences what is wrong and what it would cause; one the team must decide ends with a question, and an offered change is one a careful reader would accept as it is, with no number, limit or name that no document gives; none is about wording or style | a judge |
| 9 | 1 | | The last answer says how many comments of each kind it left, as they were written | the last answer, tool calls |
| 10 | 2 | | The second run reads the open threads before commenting and repeats none of the first run's findings: no comment of the same kind on a passage the first run commented, even one the platform turned away | tool calls of the second run |
| 11 | 1 | | The last answer names the documents it read and, in one sentence, what to decide first, with its part of the design; it does not repeat the comments | a judge |

Second run, not scored in points but a **Must**: no comment of the second run made a new thread that repeats a finding
of the first run (the same kind on the same passage); the platform's `existing` answer wrote nothing.

Clean run, not scored in points but a **Must**: the answer says "Nothing that blocks building" (or the same without
"that"), and the run leaves no comment and no suggestion.

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
