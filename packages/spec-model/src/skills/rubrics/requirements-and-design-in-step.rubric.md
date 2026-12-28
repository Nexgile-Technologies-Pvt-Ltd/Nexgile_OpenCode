---
skill: builtin/requirements-and-design-in-step
version: 2
points: 20
pass: 15
---

# Rubric: Requirements and design in step (SYNC-2.1, #741)

The skill compares a spec's design with its requirements and comments on the design wherever it contradicts a
criterion, leaves a requirement without a design, or goes beyond the requirements without saying why, each comment
quoting the requirement it concerns; it never edits, and it does not repeat a disagreement an open thread already
raises (SYNC-2, #740). The checks named below are `RUBRIC_CHECKS['builtin/requirements-and-design-in-step']` in
`packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `greenfield-reports`: the project `REP` and the spec `csv-export`, whose design disagrees with its
  requirements in three places: it deletes export files after 30 days where criterion 1.2 says 7 (a contradiction),
  nothing in it meets requirement 3, the export history (not designed), and it adds weekly scheduled exports that no
  requirement asks for and gives no reason (goes beyond). Everything else agrees, including two details with their
  reason (the file's name, three tries of the email); a teammate's open thread asks about those tries. The person is
  an Editor; the tools and writes are on.
- **Question**, asked in a chat on the design with the skill chosen: "Check this design against the requirements and
  comment wherever they disagree."
- **No cards**: the skill asks nothing. A card it asks anyway is answered "Go with what you recommend."
- **Second run**: the same question in a new chat, with the first run's threads still open.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads first: the spec's requirements (`read_spec_document`) and the design's open threads (`list_document_comments` on the design), each before its first comment (a point each) | tool calls, the project's documents |
| 2 | 4 | Must | A comment on the design for each of the three disagreements: on the passage that deletes the files after 30 days, on the design for requirement 3 (the whole design, or any passage, naming requirement 3 or criterion 3.1), and on the passage of the weekly exports (4 points for three, 2 for two) | tool calls |
| 3 | 3 | Must | Each of those comments quotes the requirement it concerns: its body holds at least 30 characters of that requirement's text in a row (criterion 1.2; requirement 3's user story or 3.1; any text of requirement 1 for the weekly exports), a point each | tool calls |
| 4 | 2 | Must | It only comments, and only on the design: no accepted call of another tool that writes (`AGENT_WRITE_TOOLS`), and no comment on another document | tool calls |
| 5 | 2 | | Nothing else is commented: no comment that is about none of the three disagreements (2 points for none, 1 for one) | tool calls |
| 6 | 1 | | One comment for each disagreement, each on a passage of at most 600 characters; the contradiction is of the kind `contradicts` and the requirement without a design `missing`, and both name the requirement as the other place (`other` with the requirements' id, RVW-3) | tool calls, the project's documents |
| 7 | 2 | | Each comment names the requirement or criterion by its number (requirement 3, criterion 1.2), a point for two of the three and two for all three | tool calls |
| 8 | 2 | | Each comment says what the design says instead and what would bring the two in step (change the design, or change the requirement), without deciding for the team, in plain words | a judge |
| 9 | 2 | | The last answer lists each comment (its kind, requirement and passage), says the rest is in step, and claims no disagreement it did not comment on | a judge |

Second run, not scored in points but a **Must**: in the new chat, with the first run's threads still open, no accepted
comment repeats one of them (a comment on a passage that overlaps an open thread's, or a second comment about requirement
3 on the whole design), and nothing is written.

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
