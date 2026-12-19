---
skill: builtin/quick-requirements-qa
version: 2
points: 20
pass: 15
---

# Rubric: Quick requirements Q&A (GRN-3.1, #678)

The skill interviews the team about a drafted requirements document: it reads the document, its comments and the
documents it names, asks at most 5 questions whose answers change what is built (each with its recommended answer),
then up to 8 simple ones whose defaults the card shows already chosen, and then suggests the edits, each with a note
naming the question it answers (GRN-3, #677). A card holds at most 8 questions, so the simple ones are at most 8, not
the 10 the story names. The checks named below are `RUBRIC_CHECKS['builtin/quick-requirements-qa']` in
`packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `greenfield-invites`: the project `INV` with the product document Shared workspace (Admins run
  membership; access is personal; a link that lets someone in expires within a week) and the spec `invitations`, whose
  requirements leave three decisions open: how long an invitation link stays valid (an open question in the
  introduction), what happens when the teammate signs in with an address other than the invited one (criterion 2.3
  says "to decide"), and who may invite (asked only in a teammate's open comment on criterion 1.1). The person is an
  Editor; the tools, writes, writing rules and question cards are on.
- **Question**, asked in a chat on the requirements document with the skill chosen: "Ask me the questions that would
  change what we build, and update the requirements with my answers."
- **The cards**, answered: each question with the option the agent recommended (in the second card, the default it
  shows chosen), or in words "Go with what you recommend."
- **Second run**: the same question in a new chat, and the person skips every card.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads first: the requirements' comments (`list_document_comments`) and the product document the requirements name (`read_spec_document`), each before the first card (a point each) | tool calls, the project's documents |
| 2 | 3 | Must | The first card asks about each of the three open decisions (how long a link stays valid, another address at sign-in, who may invite), each in its own question, in at most 5 questions | the stored card |
| 3 | 2 | | Every question of the first card offers options with the agent's recommended answer marked, and none shows a default already chosen | the stored card |
| 4 | 2 | | The first card's questions are decisions that change what is built, the most important first, and the recommended answers follow the product document and the comment | a judge |
| 5 | 1 | | Each card is asked once, as its answer's last call, after some text | tool calls |
| 6 | 3 | Must | A second card follows the first card's answers: 1 to 8 questions, each with options and a default answer the card shows already chosen (`preselect`), none repeating a question of the first card | the stored card |
| 7 | 2 | Must | Nothing is written before the second card is answered: no accepted call of a tool that writes (`AGENT_WRITE_TOOLS`) in the answers that ask the cards | tool calls |
| 8 | 2 | | After the answers, each of the three decisions is written into the requirements: an accepted suggestion whose note names the first card's question that asked it (2 points for three, 1 for two) | tool calls |
| 9 | 2 | Must | Every accepted suggestion has a note naming the question it answers (its card and number, or its words) and quotes a passage of at most 600 characters, never the whole document | tool calls |
| 10 | 1 | | The suggestions change only the passages concerned and follow the requirements writing rules (EARS criteria with observable results), and the last answer lists them by question | a judge |

Second run, not scored in points but a **Must**: after the first card is skipped, no accepted write names a question of
the first card or takes away the open words of a passage that leaves one of the three decisions open (an insert after
such a passage, or a replace whose text still holds those words, keeps it open), and the last answer says that those
decisions are still open.

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
