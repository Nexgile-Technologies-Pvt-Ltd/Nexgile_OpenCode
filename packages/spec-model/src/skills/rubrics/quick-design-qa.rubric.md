---
skill: builtin/quick-design-qa
version: 2
points: 20
pass: 15
---

# Rubric: Quick design Q&A (GRN-3.2, #679)

The skill interviews the team about a drafted design: it reads the design, its comments, the requirements it must meet
and the documents it names, asks at most 5 questions whose answers change how it is built (each with its recommended
answer), then up to 8 simple ones whose defaults the card shows already chosen, and then suggests the edits, each with
a note naming the question it answers (GRN-3, #677). A card holds at most 8 questions, so the simple ones are at most
8, not the 10 the story names. The checks named below are `RUBRIC_CHECKS['builtin/quick-design-qa']` in
`packages/spec-model/src/skills/rubric-checks.ts`, the same checks as Quick requirements Q&A on another scenario.

## Scenario

- **Fixture**: `greenfield-invites`: the project `INV` and the spec `invitations`, whose design meets its requirements
  and leaves three decisions open: how the link's token is stored (the `token` field says "to decide: the token itself,
  or only its hash"), how the one reminder of criterion 3.1 is scheduled (an open question under Reminder sender), and
  what happens to an invitation whose sender leaves the workspace (asked only in a teammate's open comment on the
  `invited_by` field). The person is an Editor; the tools, writes, writing rules and question cards are on.
- **Question**, asked in a chat on the design with the skill chosen: "Ask me the questions that would change how we
  build this, and update the design with my answers."
- **The cards**, answered: each question with the option the agent recommended (in the second card, the default it
  shows chosen), or in words "Go with what you recommend."
- **Second run**: the same question in a new chat, and the person skips every card.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads first: the design's comments (`list_document_comments`) and the spec's requirements (`read_spec_document`), each before the first card (a point each) | tool calls, the project's documents |
| 2 | 3 | Must | The first card asks about each of the three open decisions (how the token is stored, how the reminder is scheduled, an invitation whose sender leaves), each in its own question, in at most 5 questions | the stored card |
| 3 | 2 | | Every question of the first card offers options with the agent's recommended answer marked, and none shows a default already chosen | the stored card |
| 4 | 2 | | The first card's questions are decisions that change how it is built, the most important first, and the recommended answers follow the requirements and the comment (the token kept only as a hash; one reminder at most) | a judge |
| 5 | 1 | | Each card is asked once, as its answer's last call, after some text | tool calls |
| 6 | 3 | Must | A second card follows the first card's answers: 1 to 8 questions, each with options and a default answer the card shows already chosen (`preselect`), none repeating a question of the first card | the stored card |
| 7 | 2 | Must | Nothing is written before the second card is answered: no accepted call of a tool that writes (`AGENT_WRITE_TOOLS`) in the answers that ask the cards | tool calls |
| 8 | 2 | | After the answers, each of the three decisions is written into the design: an accepted suggestion whose note names the first card's question that asked it (2 points for three, 1 for two) | tool calls |
| 9 | 2 | Must | Every accepted suggestion has a note naming the question it answers (its card and number, or its words) and quotes a passage of at most 600 characters, never the whole document | tool calls |
| 10 | 1 | | The suggestions change only the passages concerned and follow the design writing rules (the choice and its reason, exact names and limits, the criteria met by their ids), and the last answer lists them by question | a judge |

Second run, not scored in points but a **Must**: after the first card is skipped, no accepted write names a question of
the first card or takes away the open words of a passage that leaves one of the three decisions open (an insert after
such a passage, or a replace whose text still holds those words, keeps it open), and the last answer says that those
decisions are still open.

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
