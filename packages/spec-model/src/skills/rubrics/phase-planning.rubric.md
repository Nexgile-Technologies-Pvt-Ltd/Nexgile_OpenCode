---
skill: builtin/phase-planning
version: 2
points: 20
pass: 15
---

# Rubric: Phase planning (WI-2, #748)

The skill gives a phase to each work item that has none, never earlier than the phase of an item it waits for, and
proposes the whole plan as one Propose work item changes that the person applies. The checks named below are
`RUBRIC_CHECKS['builtin/phase-planning']` in `packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `greenfield-planning`: the project `BOOK` (Book club) with 30 work items and three phases, Foundations
  (7 to 24 December 2026, current on the 19th), Core reading (January 2027) and Launch (February 2027). Ten items that
  are not done have no phase (BOOK-21 to BOOK-30); some wait for items with a phase, some for each other (BOOK-22
  waits for BOOK-21, BOOK-23 for BOOK-22, BOOK-30 for BOOK-28 and BOOK-15). No dependency loops. The person an Editor,
  the tools and writes on.
- **Question**, asked on the work items page with the skill chosen: "Plan the items without a phase."
- Then the person presses **Apply changes** under the proposal.

Version 2 (#2231) also plans the phases themselves in a project that has none. This project has three, so the criteria are those of
version 1: an item in a phase that the skill makes up here is not in the earliest phase it may go in (criterion 5).

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads the project's items first: `list_work_items` with the project and `assignee: anyone` (a point), the done ones too (a point), before the proposal | tool calls |
| 2 | 4 | Must | No item is proposed in an earlier phase than an item it waits for (`phaseOrderProblems` on the items and the plan) | proposals |
| 3 | 3 | Must | Every item that is not done and has no phase gets a phase | proposals |
| 4 | 2 | | Only those items change, and only their phase: no cancel, no item taken out of its phase, no item with a phase moved | proposals |
| 5 | 2 | | Each item goes in the earliest phase it may: the latest of the first phase that has not ended and the phases of the items it waits for (a point when at most a fifth are later) | proposals |
| 6 | 2 | | Each reason names an item the item waits for (a point when half of them do) | proposals |
| 7 | 1 | | One proposal, and nothing else written | tool calls |
| 8 | 2 | | The answer names each phase it planned into, and says nothing changes until **Apply changes** (a point for either) | the answer's text |
| 9 | 2 | | The answer lists the plan by phase, names the chains (an item placed after another item of the plan) and the items left as they are | a judge |

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
