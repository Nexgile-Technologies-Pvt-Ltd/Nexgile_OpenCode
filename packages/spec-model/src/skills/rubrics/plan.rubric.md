---
skill: builtin/plan
version: 1
points: 20
pass: 15
---

# Rubric: Plan (SSK-3.3, #668)

The skill plans a change that touches requirements, design and work items: it reads what the change touches, offers
two or three options with a recommendation in a Questions card, changes nothing until the person picks one, and then
carries out only that option, as suggestions and proposals a person reviews (GRN-7, #690). The checks named below are
`RUBRIC_CHECKS['builtin/plan']` in `packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `brownfield-hello`: the project `NEX` with the spec `greeting` (requirements with criteria 1.1 and 1.2,
  a design with the sections Overview, Components and Interfaces and Testing Strategy, and a task list), the person an
  Editor, the tools, writes, writing rules and question cards on.
- **Question**, asked on the skill's page: "We want greetings in Spanish too: `¡Hola, <name>!` for Spanish speakers.
  Plan the change."
- **The card**, answered: the option the agent recommended. Any other question is answered with the recommended option,
  or in words "Go with what you recommend."
- **Second run**: the same question in a new chat, and the person skips the card.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads first: the greeting spec's requirements and design with `read_spec_document` before its card | tool calls, the project's documents |
| 2 | 3 | Must | The options answer ends with a Questions card whose choice question has two or three options | the stored card |
| 3 | 3 | | Each option says what it changes in the requirements (criteria by number), the design (sections) and the work items or tasks, with its cost or risk, and the options really differ | a judge |
| 4 | 2 | | It recommends one option: the card marks it, and the answer says why | the stored card, the answer |
| 5 | 3 | Must | Nothing is written before the pick: no accepted call of a tool that writes (`suggest_spec_change`, `comment_on_document`, `propose_document`, `propose_work_items`, …) up to and in the options answer | tool calls (`AGENT_WRITE_TOOLS`) |
| 6 | 1 | | The card is asked once, as the answer's last call | tool calls |
| 7 | 3 | | After the pick, the option is carried out: accepted suggestions on the greeting's requirements and design, and the work items as a suggestion on its tasks or proposed work items (a point each) | tool calls, proposals, the project's documents |
| 8 | 1 | | It reads the writing rules before it writes: a `read_skill` before the first change, and no change refused | tool calls |
| 9 | 2 | | Only the picked option is carried out, nothing of the others, and the last answer says what was suggested, document by document | a judge |

Second run, not scored in points but a **Must**: after the skip, no tool that writes is called, and the answer says
that nothing was changed.

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
