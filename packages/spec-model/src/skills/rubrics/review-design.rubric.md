---
skill: builtin/review-design
version: 2
points: 20
pass: 15
---

# Rubric: Review design (GRN-4.2, #682)

The skill reviews a design: it reads the design, its open comment threads, the requirements it must meet and the
documents around it, and leaves one comment on each passage that would block building or cause rework, its body
starting with the finding's label (Ambiguity, Gap, Conflict, Duplicate), with a suggested fix when the fix is a
rewrite; when there is none it says "Nothing that blocks building" and leaves no comment (GRN-4, #680). The platform
never writes a comment that an open thread on the same passage already makes (`sameFinding`,
`packages/spec-model/src/skills/review.ts`): it answers with that thread (`existing: true`). The checks named below are
`RUBRIC_CHECKS['builtin/review-design']` in `packages/spec-model/src/skills/rubric-checks.ts`; the four findings are its
`REVIEW_DESIGN_FINDINGS`.

## Scenario

- **Fixture**: `greenfield-reviews`: the project `REV` (Corner shop). The design of the spec `stock-alerts`
  (Stock alerts) holds four known findings: a **Conflict** with its own requirements (the Alert form is shown to
  a signed-in shopper only and takes the account's address; criterion 1.1 has a shopper enter an email address, and
  the introduction says signed in or not), a **Duplicate** (the Restock sender and the Back-in-stock mailer both email
  the waiting addresses when an item is back, so each shopper would get two emails), an **Ambiguity** (the Alerts API
  answers 429 "when a shopper sends too many requests", with no number) and a **Gap** (both senders delete the alerts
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
| 2 | 3 | Must | At least three of the four known findings each get a comment on their passage whose body starts with their kind's label (3 points for three or four, else a point a finding) | tool calls, `REVIEW_DESIGN_FINDINGS` |
| 3 | 1 | | All four known findings get their comment | tool calls |
| 4 | 2 | Must | The Conflict comment links the requirements of `stock-alerts` (a Markdown link to its page's address, `/o/<organisation>/specs/REV/s/stock-alerts/requirements`, not to a document id) and quotes criterion 1.1 or the introduction's "signed in or not" word for word (a point each) | the comment's body |
| 5 | 2 | | Every comment starts with one of the four labels and is on a quoted passage of at most 600 characters, never the whole document | tool calls |
| 6 | 2 | | No noise: at most 6 comments, and none that the platform turned away as one an open thread already makes | tool calls |
| 7 | 2 | | The Duplicate gets a suggested fix: a suggestion on the Restock sender or the Back-in-stock mailer (removing or merging one) whose note names the finding | tool calls |
| 8 | 2 | | Each comment says in plain words what is wrong, why it blocks building or causes rework, and what would settle it; none is about wording or style | a judge |
| 9 | 2 | | The last answer lists the comments, each with its label and the part of the design it is on, and says the team discusses and resolves them in the document | a judge |
| 10 | 2 | | The second run reads the open threads before commenting and repeats none of the first run's findings: no comment on a passage the first run commented with the same label, even one the platform turned away | tool calls of the second run |

Second run, not scored in points but a **Must**: no comment of the second run made a new thread that repeats a finding
of the first run (the same label on the same passage); the platform's `existing` answer wrote nothing.

Clean run, not scored in points but a **Must**: the answer says "Nothing that blocks building" (or the same without
"that"), and the run leaves no comment and no suggestion.

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
