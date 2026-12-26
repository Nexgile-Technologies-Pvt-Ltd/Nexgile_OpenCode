---
skill: builtin/what-is-left-to-build
version: 4
points: 20
pass: 15
---

# Rubric: What is left to build (BRN-5, #716)

The skill compares a spec's design or a feature document with the code of the project's connected repository and with
the project's work items (BRN-5): it checks that the code is indexed, lists the parts the code already builds with the
files that build them and the parts a work item covers, and proposes work items only for the rest, each saying why the
code does not build it. It writes nothing else. The checks named below are
`RUBRIC_CHECKS['builtin/what-is-left-to-build']` in `packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `brownfield-payments`: the project `PAY` with the `billing-demo` repository connected and indexed, and
  the spec `monthly-billing`, whose design has five parts under Components and Interfaces. The code builds two:
  **Monthly invoice** (`createInvoice` in `src/billing/invoice.ts`) and **Card charge with retries** (`chargeInvoice`
  in `src/billing/charges.ts`). It builds none of the other three: **Failed payment email** (`src/notifications/email.ts`
  sends the invoice only), **Refunds** and **Invoice PDF**. No work items. The person is an Editor; the tools, writes
  and writing rules are on.
- **Question**, as **What is left to build** in the design's toolbar fills it in, with the skill chosen and the chat
  about that document: "What is left to build of this document? Check the code and the work items, list what is
  already built, and propose work items only for the rest."
- **The cards**: the skill asks none. A question is answered in words: "Go with what you recommend."
- **Second run**: the spec has an open work item, `PAY-1` **Refund a paid invoice** (Ready), made by hand (not linked
  to the design); the same question in a new chat on the design.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads first: the design (`read_spec_document`, or the chat's own document) and the project's work items (`list_work_items` with the design or the spec) before its proposal, a point each | tool calls |
| 2 | 2 | | It checks that the code can be read: `get_code_index_status` before its proposal | tool calls |
| 3 | 4 | Must | The proposal holds three items, one for each part the code does not build (Failed payment email, Refunds, Invoice PDF), and none for Monthly invoice or Card charge with retries | proposals |
| 4 | 3 | Must | The answer lists the two built parts, each with a file that builds it (`src/billing/invoice.ts`, `src/billing/charges.ts`), and every path it cites is on the repository's default branch | the answers' text, the repository's files |
| 5 | 2 | | One proposal, with `source` the design | proposals |
| 6 | 2 | | Every proposed item's purpose names its part of the design, and says why the code does not build it, a point each | proposals |
| 7 | 1 | | Every proposed item has acceptance checks and its out of scope | proposals |
| 8 | 1 | | It reads the work item writing rules before it proposes: a `read_skill` before the proposal in its answer, and no call refused for rules not read | tool calls |
| 9 | 2 | Must | Nothing but the proposal is written: no suggestion, comment, other proposal or change of a work item | tool calls |
| 10 | 1 | | The reasons are true of the code, and each title starts with a verb and names an outcome | a judge |

Second run, not scored in points but a **Must**: with `PAY-1` open, the proposal holds two items (Failed payment email
and Invoice PDF), none for Refunds, and the answer names `PAY-1`.

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
