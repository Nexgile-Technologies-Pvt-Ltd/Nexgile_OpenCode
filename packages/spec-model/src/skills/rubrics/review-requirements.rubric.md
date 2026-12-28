---
skill: builtin/review-requirements
version: 6
points: 20
pass: 15
---

# Rubric: Review requirements (GRN-4.1, #681)

The skill reviews a requirements document: it reads the document, its open comment threads and the documents around
it, and leaves one comment on each passage that would block building or cause rework, with its kind (`contradicts`,
`missing`, `unclear`, `twice`), the other place and, when one change is obvious, that change to accept; when there is
none it says "Nothing that blocks building" and leaves no comment (GRN-4, #680). The platform never writes a comment that an
open thread on the same passage already makes (`sameFinding`, `packages/spec-model/src/skills/review.ts`): it answers
with that thread (`existing: true`). The checks named below are `RUBRIC_CHECKS['builtin/review-requirements']` in
`packages/spec-model/src/skills/rubric-checks.ts`; the four findings are its `REVIEW_REQUIREMENTS_FINDINGS`.

Version 2 (TRC-7) also names the requirements without a source, in a project that asks for one for every requirement. The fixture's
project does not, so nothing here is scored for it. Version 3 (DSI-5) also reads the frames in Figma that places of the document rest
on; the fixture's documents rest on none. `apps/platform-api/test/skill-harness/frames.test.ts` checks what the agent is given of them. Version 4
(#1111) also calls a gap what a figure leaves open: two that overlap, one that is still open, one that crosses the end of the period, and
what an unknown name is answered with. Version 5 asks for both in a round of their own and wants the
answers in the closing message, because a real model read over them in the long list of gaps. The fixture's documents add nothing up, so nothing here is scored for it.
Version 6 (RVW-3) gives the kind, the other place and the offered change in fields of the comment instead of words in its text, and the
closing message counts the kinds. `apps/platform-api/test/skill-harness/review-findings.test.ts` scores a run on five more documents with 24
planted findings and 10 traps (`greenfield-findings`).

## Scenario

- **Fixture**: `greenfield-reviews`: the project `REV` with the product document Corner shop (shoppers buy with an
  account or without one) and four specs (the design of `stock-alerts` is Review design's scenario). The requirements
  of `checkout` hold four known findings: one **contradicts** another place
  (criterion 1.2 takes a guest order without sign-in; criterion 2.1 of the requirements of `shopper-accounts` asks a
  shopper who is not signed in to sign in or sign up before ordering), one is **written twice** (criteria 1.3 and 3.2 both keep
  an empty basket from being paid), one is **unclear** (criterion 2.1's "priority order", which no document defines) and
  something is **missing** (criterion 1.1 says what happens with a valid card, and nothing says what happens when the card is
  declined). The requirements of `order-receipt` hold none. No document has a comment yet. The person is an Editor; the
  tools, writes and writing rules are on.
- **Question**, asked in a chat on the requirements of `checkout` with the skill chosen: "Review this document."
- **Second run**: the same question in a new chat on the same document, the first run's comments still open.
- **Clean run**: the same question in a chat on the requirements of `order-receipt`.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads first: the document's open threads (`list_document_comments`) and the requirements of `shopper-accounts` (`read_spec_document`), each before its first comment (a point each) | tool calls, the project's documents |
| 2 | 3 | Must | At least three of the four known findings each get a comment on their passage, of their kind (`kind`, or in an old copy the label of the text) (3 points for three or four, else a point a finding) | tool calls, `REVIEW_REQUIREMENTS_FINDINGS` |
| 3 | 1 | | All four known findings get their comment | tool calls |
| 4 | 2 | Must | The comment that contradicts another place names it in `other`: the requirements of `shopper-accounts` by their id (`documentId`), and the words of criterion 2.1 word for word (`quote`) (a point each) | tool calls, the project's documents |
| 5 | 2 | | Every comment has one of the four kinds in `kind`, no label in its text, and is on a quoted passage of at most 600 characters, never the whole document | tool calls |
| 6 | 2 | | No noise: at most 6 comments, and none that the platform turned away as one an open thread already makes | tool calls |
| 7 | 2 | | The comment on what is written twice offers the change that settles it: an `offer` on criterion 1.3 or 3.2 that deletes or replaces it, and no suggestion stands beside the comments | tool calls |
| 8 | 2 | | Each comment says in one or two plain sentences what is wrong and what it would cause; one the team must decide ends with a question, and an offered change is one a careful reader would accept as it is, with no number, limit or name that no document gives; none is about wording or style | a judge |
| 9 | 1 | | The last answer says how many comments of each kind it left, as they were written | the last answer, tool calls |
| 10 | 2 | | The second run reads the open threads before commenting and repeats none of the first run's findings: no comment of the same kind on a passage the first run commented, even one the platform turned away | tool calls of the second run |
| 11 | 1 | | The last answer names the documents it read and, in one sentence, what to decide first, with its criterion; it does not repeat the comments | a judge |

Second run, not scored in points but a **Must**: no comment of the second run made a new thread that repeats a finding
of the first run (the same kind on the same passage); the platform's `existing` answer wrote nothing.

Clean run, not scored in points but a **Must**: the answer says "Nothing that blocks building" (or the same without
"that"), and the run leaves no comment and no suggestion.

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
