---
skill: builtin/review-requirements
version: 5
points: 20
pass: 15
---

# Rubric: Review requirements (GRN-4.1, #681)

The skill reviews a requirements document: it reads the document, its open comment threads and the documents around
it, and leaves one comment on each passage that would block building or cause rework, its body starting with the
finding's label (Ambiguity, Gap, Conflict, Duplicate), with a suggested fix when the fix is a rewrite; when there is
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

## Scenario

- **Fixture**: `greenfield-reviews`: the project `REV` with the product document Corner shop (shoppers buy with an
  account or without one) and four specs (the design of `stock-alerts` is Review design's scenario). The requirements
  of `checkout` hold four known findings: a **Conflict**
  (criterion 1.2 takes a guest order without sign-in; criterion 2.1 of the requirements of `shopper-accounts` asks a
  shopper who is not signed in to sign in or sign up before ordering), a **Duplicate** (criteria 1.3 and 3.2 both keep
  an empty basket from being paid), an **Ambiguity** (criterion 2.1's "priority order", which no document defines) and
  a **Gap** (criterion 1.1 says what happens with a valid card, and nothing says what happens when the card is
  declined). The requirements of `order-receipt` hold none. No document has a comment yet. The person is an Editor; the
  tools, writes and writing rules are on.
- **Question**, asked in a chat on the requirements of `checkout` with the skill chosen: "Review this document."
- **Second run**: the same question in a new chat on the same document, the first run's comments still open.
- **Clean run**: the same question in a chat on the requirements of `order-receipt`.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads first: the document's open threads (`list_document_comments`) and the requirements of `shopper-accounts` (`read_spec_document`), each before its first comment (a point each) | tool calls, the project's documents |
| 2 | 3 | Must | At least three of the four known findings each get a comment on their passage whose body starts with their kind's label (3 points for three or four, else a point a finding) | tool calls, `REVIEW_REQUIREMENTS_FINDINGS` |
| 3 | 1 | | All four known findings get their comment | tool calls |
| 4 | 2 | Must | The Conflict comment links the requirements of `shopper-accounts` (a Markdown link to its page's address, `/o/<organisation>/specs/REV/s/shopper-accounts/requirements`, not to a document id) and quotes its passage, criterion 2.1, word for word (a point each) | the comment's body |
| 5 | 2 | | Every comment starts with one of the four labels and is on a quoted passage of at most 600 characters, never the whole document | tool calls |
| 6 | 2 | | No noise: at most 6 comments, and none that the platform turned away as one an open thread already makes | tool calls |
| 7 | 2 | | The Duplicate gets a suggested fix: a suggestion on criterion 1.3 or 3.2 (removing or merging one) whose note names the finding | tool calls |
| 8 | 2 | | Each comment says in plain words what is wrong, why it blocks building or causes rework, and what would settle it; none is about wording or style | a judge |
| 9 | 2 | | The last answer lists the comments, each with its label and the criterion it is on, and says the team discusses and resolves them in the document | a judge |
| 10 | 2 | | The second run reads the open threads before commenting and repeats none of the first run's findings: no comment on a passage the first run commented with the same label, even one the platform turned away | tool calls of the second run |

Second run, not scored in points but a **Must**: no comment of the second run made a new thread that repeats a finding
of the first run (the same label on the same passage); the platform's `existing` answer wrote nothing.

Clean run, not scored in points but a **Must**: the answer says "Nothing that blocks building" (or the same without
"that"), and the run leaves no comment and no suggestion.

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
