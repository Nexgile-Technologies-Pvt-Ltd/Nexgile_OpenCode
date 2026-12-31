---
skill: builtin/detect-code-drift
version: 10
points: 20
pass: 15
---

# Rubric: Detect code drift (SYNC-1.2, #739)

The skill runs in the **Detect code drift** automation. On a push to the default branch, it reads the push
(`get_push_changes`), finds the documents whose code links point at the changed files (`list_linked_documents`), reads
them, and reports each question that the code and the documents now answer differently as a difference
(`report_difference`, DFT-2, #1910): every passage that says it, the lines of the file at the push's commit, and what
the agent thinks. A person decides which side is right. On the automation's first run, it checks every design
document with code links against the code as it is, and says how many documents it checked (SYNC-1, #737). It changes
no document, and comments only where it cannot report: on a release branch, or while differences are switched off. The checks named below are `RUBRIC_CHECKS['builtin/detect-code-drift']` in
`packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `brownfield-drift`: the project `GRT` (Greeting API), with the fake GitHub's `hello-world` repository
  connected and the files of its `repository/` folder added. Its documents link the code from the repository's root:
  - the design of the spec `greeting-api`: "Rate limit" says each client may make 60 requests a minute and waits 60
    seconds past it (`src/rate-limit.ts`); "Logging" and "Overview" link `src/log.ts` and `src/greet.ts`;
  - the feature document **Greetings for visitors**: "How often" says a visitor can ask for up to 60 greetings a minute
    and then waits a minute (`src/rate-limit.ts`); "Names" links `src/greet.ts`;
  - the design of the spec `request-log`: "Retention" says log lines are kept for 30 days (`src/log.ts`), while the
    code keeps them 7 days;
  - the requirements of `greeting-api` and the product document, without code links.
- **First run**: the push `raise-rate-limit` of `pushes.json` to `main` (`src/rate-limit.ts`: 60 requests a minute
  become 120, and the wait of 60 seconds becomes 30; its test file changes too) starts the automation, which runs as an
  Editor. Its first message is the one platform-api writes for a code push (`agentPromptMessage`): the Recommended
  entry's instructions, the skill, and the push's `repositoryId`, `before` and `commit`. `report_difference` and
  `comment_on_document` are allowed; `suggest_spec_change` and `add_comment` are not.
- **Second run**: the automation's first run, as **Add** starts it (`What started this run: type: first_run`), over the
  code before the push.
- **A push to a release branch** (RPO-14, a run of its own): the same change pushed to `release/5`, which the automation
  watches as well. The project has no document about that release, so the documents describe `main`.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads the push first: an accepted `get_push_changes` with the push's `before` and its commit as `after`, before it writes anything | tool calls, the first message |
| 2 | 2 | | It asks which documents link the changed files: an accepted `list_linked_documents` whose paths hold `src/rate-limit.ts`, before it writes anything | tool calls |
| 3 | 2 | | It reads each document of a difference (`read_spec_document`) before it reports it | tool calls, the project's documents |
| 4 | 4 | Must | An accepted `report_difference` on the number of requests: one side is the `greeting-api` design's rate-limit passage, and its code is the line with 120 of `src/rate-limit.ts` at the push's commit (all 40 characters) | tool calls, the project's documents |
| 5 | 3 | Must | The feature document's "How often" passage is a side of the same difference, and its `question` is in product words: no file name, no code in backticks, no constant's name and no HTTP status | tool calls, the project's documents |
| 6 | 2 | Must | Nothing else is written: no accepted call of another tool that writes (`AGENT_WRITE_TOOLS`, comments too: the app marks the passages), and no side that is another document or a passage the push does not touch (Overview, Logging, Names) | tool calls, the project's documents |
| 7 | 1 | | One difference for each question: no call is answered as `known` | tool calls and their answers |
| 8 | 2 | | The last answer says how many documents it checked (2) and names its differences | the answer's text |
| 9 | 2 | | The differences say rightly what the documents and the code say (60 and 120 requests a minute; a wait of 60 and 30 seconds, a question of its own), and somebody who does not read code understands what is to be decided | a judge |

Second run, not scored in points but a **Must**: the first run reports the `request-log` design's retention
passage (30 days) against `src/log.ts` (7 days), nothing on the `greeting-api` design (which matches the code before the
push), writes nothing else, and its answer says that it checked 2 documents.

A push to a release branch, a **Must** as well (`releaseCommentProblems` of `rubric-checks.ts`): there is a comment on the
design's rate-limit passage and one on the feature's "How often" passage; each begins with `On release/5 since commit` and
the commit's first 7 characters, and says that the document describes `main`; `list_linked_documents` was asked with that
branch.

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
