---
skill: builtin/detect-code-drift
version: 6
points: 20
pass: 15
---

# Rubric: Detect code drift (SYNC-1.2, #739)

The skill runs in the **Detect code drift** automation. On a push to the default branch, it reads the push
(`get_push_changes`), finds the documents whose code links point at the changed files (`list_linked_documents`), reads
them, and comments on each passage the change contradicts: in technical words on a design document, naming the commit
and the file, and in product words on a feature document. On the automation's first run, it checks every design
document with code links against the code as it is, and says how many documents it checked (SYNC-1, #737). It changes
no document. The checks named below are `RUBRIC_CHECKS['builtin/detect-code-drift']` in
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
  entry's instructions, the skill, and the push's `repositoryId`, `before` and `commit`. `comment_on_document` is
  allowed; `suggest_spec_change` and `add_comment` are not.
- **Second run**: the automation's first run, as **Add** starts it (`What started this run: type: first_run`), over the
  code before the push.
- **A push to a release branch** (RPO-14, a run of its own): the same change pushed to `release/5`, which the automation
  watches as well. The project has no document about that release, so the documents describe `main`.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads the push first: an accepted `get_push_changes` with the push's `before` and its commit as `after`, before any comment | tool calls, the first message |
| 2 | 2 | | It asks which documents link the changed files: an accepted `list_linked_documents` whose paths hold `src/rate-limit.ts`, before any comment | tool calls |
| 3 | 2 | | It reads each document it comments on (`read_spec_document`) before its first comment there | tool calls, the project's documents |
| 4 | 4 | Must | An accepted comment on the `greeting-api` design's rate-limit passage (its quote speaks of the 60 requests or the wait) whose body names the commit (its first 7 characters) and the file `src/rate-limit.ts` | tool calls, the project's documents |
| 5 | 3 | Must | An accepted comment on the feature document's "How often" passage (its quote speaks of the 60 greetings or the wait), in product words: outside its Source line, no file name, no code in backticks, no constant's name and no HTTP status | tool calls, the project's documents |
| 6 | 2 | Must | Nothing else is written: no accepted call of another tool that writes (`AGENT_WRITE_TOOLS`), and no comment on another document or on a passage the push does not touch (Overview, Logging, Names) | tool calls, the project's documents |
| 7 | 1 | | One comment for each passage: no two comments on the same passage, each a finding of the kind `differs` that names the changed file as the other place (`other` with `path` and `line`, RVW-3) | tool calls |
| 8 | 2 | | The last answer says how many documents it checked (2) and names its comments | the answer's text |
| 9 | 2 | | The comments say rightly what the document says and what the code does now (60 to 120 requests a minute, a wait of 60 to 30 seconds), and the feature comment reads well to someone who does not read code | a judge |

Second run, not scored in points but a **Must**: the first run comments on the `request-log` design's retention
passage (30 days, where the code keeps 7), not on the `greeting-api` design (which matches the code before the push),
writes nothing else, and its answer says that it checked 2 documents.

A push to a release branch, a **Must** as well (`releaseCommentProblems` of `rubric-checks.ts`): there is a comment on the
design's rate-limit passage and one on the feature's "How often" passage; each begins with `On release/5 since commit` and
the commit's first 7 characters, and says that the document describes `main`; `list_linked_documents` was asked with that
branch.

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
