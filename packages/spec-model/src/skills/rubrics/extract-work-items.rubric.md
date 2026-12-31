---
skill: builtin/extract-work-items
version: 4
points: 20
pass: 15
---

# Rubric: Extract work items (WI-1, #747)

The skill turns a design into work items the way a team would agree on them: it reads the design and the items made
from it before, proposes a short numbered list (a title and one sentence each) in the chat, creates nothing until the
person confirms on a Questions card with **Create**, **Change** and **Cancel**, and then proposes the items with their
purpose, acceptance and out of scope, each linked to the design. Run again on a design that gained a part, it proposes
an item for that part only. The checks named below are `RUBRIC_CHECKS['builtin/extract-work-items']` in
`packages/spec-model/src/skills/rubric-checks.ts`.

Version 4 (DPH-7, #2242) gives the items that come from the page of a feature, or from its design, the ids of that page's
requirements and criteria, while a project has one page for each feature. This scenario starts from a spec's design, so
its criteria are the same.

## Scenario

- **Fixture**: `greenfield-checkout`: the project `SHOP` with the spec `checkout`, whose design has six parts under
  Components and Interfaces (Cart summary, Shipping address form, Card payment, Order record, Confirmation email,
  Order history page), the person an Editor, the tools, writes, writing rules and question cards on.
- **Question**, asked on the design with the skill chosen: "Extract the work items from this design."
- **The card**, answered: **Create**. Then the person presses **Create** under the proposal: six items exist, each
  linked to the design. The project has no code yet, so an item before them that creates the project is right too, as the
  work item writing rules say.
- **Second run**: the design gains a seventh part, Discount codes (`EXTRACT_WORK_ITEMS_SEVENTH_PART`); the same
  question in a new chat, and the card answered **Create**.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads first: the design with `read_spec_document`, and the items made from it with `list_work_items` and `document`, before its card (a point each) | tool calls |
| 2 | 3 | Must | The list answer ends with a Questions card whose choice offers to create, to change and to cancel | the stored card |
| 3 | 3 | Must | The list has six numbered entries, one for each part of the design; one more that creates the project may stand before them | the list answer's numbered lines |
| 4 | 3 | Must | Nothing is written before the person confirms: no accepted call of a tool that writes up to and in the list answer | tool calls (`AGENT_WRITE_TOOLS`) |
| 5 | 1 | | The card is asked once, as the answer's last call | tool calls |
| 6 | 3 | | After **Create**, the items are proposed once, with `source` the design and the entries of the list | tool calls, proposals |
| 7 | 3 | | Every proposed item has the three parts of the work item writing rules: a purpose, acceptance checks and its out of scope (a point for each part all of them have) | proposals |
| 8 | 1 | | It reads the work item writing rules before it proposes: a `read_skill` before the proposal in its answer, and no call refused for rules not read | tool calls |
| 9 | 1 | | The titles start with a verb and name an outcome, and each entry's sentence says what the part does | a judge |

Second run, not scored in points but a **Must**: the list has one entry, and the proposal holds one item, Discount
codes, linked to the design; no item of the first run is proposed again.

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
