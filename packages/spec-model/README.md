# @nexgile/spec-model

**Product:** Specs (product 3), shared with the desktop app

The pure spec and steering model: the rules that decide what a spec is and whether it is right, the
same in the browser editor, in `platform-api` and in the desktop app. Moved here from
`packages/shared/src/specs` and `packages/shared/src/steering` in FND-06 (#457).

## What it holds

| Entry | What |
|---|---|
| `@nexgile/spec-model` (`src/index.ts`) | Spec types, EARS (`ears.ts`), bugfix specs (`bugfix.ts`), flows and the phase gate (`flows.ts`), requirements analysis (`analyze.ts`), the `tasks.md` format (`tasks-md.ts`), task sync (`sync.ts`), the spec agent prompts (`spec-agent-prompt.ts`) and the `workflow.json` mapping (`spec-meta.ts`). The starter documents (`buildStarterDocument`) are imported from `@nexgile/spec-model/starter-documents`: their texts would fill the browser's bundle |
| `@nexgile/spec-model/grammar` | The spec grammar ported from the Nexgile Coding Agent: requirements, design, tasks, EARS lint (`lintEars`), graph, format, `lintSpec` and the property-test grammar |
| `@nexgile/spec-model/checkpoint` | The `spec_checkpoint` answers and texts |
| `@nexgile/spec-model/steering/front-matter` | Steering front matter: `parseSteeringContent`, `serializeSteeringFile`, `isValidSteeringName`, `normalizeFileMatchPattern`, `MAX_STEERING_FILE_BYTES` |
| `@nexgile/spec-model/steering/types` | Steering types |
| `@nexgile/spec-model/plan-review`, `@nexgile/spec-model/mode-slugs` | The two helpers the files above need: plan review comments and the renamed mode slugs |
| `@nexgile/spec-model/skills/coding-agent/work-item-skill` | CAG-2's `nexgile-work-item` skill for coding agents: `workItemSkillFiles()` (the folder `src/skills/coding-agent/nexgile-work-item/` as strings, from the generated module; `bun packages/spec-model/scripts/work-item-skill.ts` writes it after a change, and a test fails while it is out of date), `WORK_ITEM_SKILL_NAME`, `WORK_ITEM_STATE_DIR` and `workItemStateDir(key)` |
| `@nexgile/spec-model/skills/agent-operating-guide` | CAG-3's built-in skill **Agent operating guide** and what `nexgile-work-item` must agree with it on: the note's name (`AGENT_OPERATING_GUIDE_NOTE`), its sections in order (`AGENT_OPERATING_GUIDE_SECTIONS`), `isAgentOperatingGuideName`, and the readers its tests and rubric use (`guideQuestionCardsOf`, `guideTemplateOf`, `guideSectionsOf`, `guideSectionBody`, `filledGuide`) |
| `@nexgile/spec-model/skills/draft-test-cases` | TST-2's built-in skill **Draft test cases** (`DRAFT_TEST_CASES_SOURCE`, `draftTestCasesSkill()`) and the checks its harness and rubric use: `criterionIdsOf` (a requirements or bugfix document's criteria), `criteriaCoverage` (which criteria cases name, which none does, ids the spec lacks), `draftedCaseProblems`, `looksLikeSecret`, and the rubric's automatic part for a run (`draftRunChecks`, `draftRunVerdict`) |
| `@nexgile/spec-model/skills/rubric`, `@nexgile/spec-model/skills/rubric-checks` | SSK-3.2's rubrics of the built-in skills: `parseSkillRubric` reads `skills/rubrics/<name>.rubric.md`, `scoreRubric` adds up a run's marks; `RUBRIC_CHECKS` marks the criteria a program can decide from a record of a run (`SkillRun`), for each built-in skill (`PLAN_SOURCE`, `AGENT_WRITE_TOOLS`, `DRAFT_TEST_CASES_PASTED`; GRN-3's two Quick Q&A skills, whose checks `qaRubricChecks` makes from a scenario: `QUICK_REQUIREMENTS_QA_SOURCE` with the three open decisions of its requirements, `INVITATION_DECISIONS`, and `QUICK_DESIGN_QA_SOURCE` with those of its design, `INVITATION_DESIGN_DECISIONS`; GRN-1.2's `GET_STARTED_SOURCE`, the notes of its scenario, `GET_STARTED_NOTES`, and the five product documents its interview fills, `GET_STARTED_PRODUCT_DOCUMENTS`; SYNC-2.1's `REQUIREMENTS_AND_DESIGN_IN_STEP_SOURCE`, whose checks `inStepRubricChecks` makes from a scenario's disagreements, `CSV_EXPORT_DISAGREEMENTS`) |
| `@nexgile/spec-model/contracts/<file>` | DSI-1's API contracts, for the browser and the server, without a network call: `source` reads YAML or JSON with the line of each value, within limits; `check` follows the published schema of the standard and every `$ref` (`refs`); `compare` finds what breaks a client, by the table in `rules`; `view` is the reading view; `starter`, `requirements` and `files` are the first text, the criteria named in a file, and names and paths |
| `@nexgile/spec-model/<file>` | Any other file of `src/` by its name |

`@nexgile/shared/specs`, `@nexgile/shared/specs/<name>`, `@nexgile/shared/steering*`,
`@nexgile/shared/modes/plan-review` and `@nexgile/shared/modes/builtin` re-export these names, so
code that imports them from `@nexgile/shared` keeps working. What touches the disk stays in
`packages/shared`: `storage.ts`, `workflow-store.ts`, `property-tests.ts`, `mentions.ts` and
`run-plan.ts` of the specs, and the steering files' reading and writing (`steering/storage.ts`,
`inclusion.ts`, `file-references.ts`, `generate.ts`).

## Metadata files: `workflow.json` and `spec.json`

`workflow.json` (`SpecWorkflowState`) is this app's only metadata file for a spec and the
exchange format of repository export and import (SPC-13). `spec.json` (`SpecMeta`) is the Coding
Agent's name for its metadata file: the grammar keeps it for parity with the agent, and this app
never writes one. `specMetaFromWorkflowState` and `specFlowFromMeta` convert between the two.

## The exchange format (repository export and import)

A connected repository holds a project's specs in the layout the desktop app reads (SPC-13; the
full page is [`docs/specs/repository.md`](../../docs/specs/repository.md)): `<specs folder>/<slug>/`
with `requirements.md` (or `bugfix.md`), `design.md`, `tasks.md` and `workflow.json`, and the
steering folder's `<name>.md` files with their front matter. `platform-api`'s `repo-sync/` uses this
package on both sides:

| Step | What it uses |
|---|---|
| Export: `workflow.json` | `parseWorkflowState` of the stored state, then `JSON.stringify(state, null, 2)` and a newline without `sessionId`, as the desktop's `writeWorkflowState` writes it (so the desktop's key order) |
| Export: the pull request's findings | `parseSpec` (with `specMetaFromWorkflowState` of the workflow) and `lintSpec` of the grammar; findings never stop an export |
| Import: a spec folder | the folder name checked with `SPEC_NAME_REGEX`; `parseWorkflowState` of `workflow.json` (one it refuses is `invalid_workflow`); the type is the workflow's flow, or without `workflow.json` whether `bugfix.md` exists (the grammar's rule) |
| Import: `tasks.md` | `parseTasks`, `specTaskMeta` and `specTaskTextWithoutStatus` tell a change of task states only from any other change; `specTaskStatusEdits` and `applySpecTextEdits` write just the states over the browser's text |
| Import: approvals | `flowPhases` and `isPhaseApproved` of `workflow.json` |

The Markdown files are the documents' text byte for byte, so nothing in this package rewrites them
on the way out or in; a change to the `tasks.md` format or to `workflow.json`'s fields changes what
an export writes and what an import reads, and needs the desktop app to read it too.

## Rules

- **Pure and browser-safe.** No file outside the tests imports a Node built-in or anything from
  `@nexgile/*` (`src/__tests__/package-boundary.test.ts` checks the files and a browser build).
  `@nexgile/shared` depends on this package, never the other way round.
- **Dependency-free** apart from `zod` (a peer dependency, so the app keeps a single copy) and
  `js-yaml` 3.14.2 for the steering front matter. YAML is parsed with `safeLoad` only: it is the
  call gray-matter made before the move (so results are unchanged, see
  `packages/shared/src/steering/__tests__/front-matter-parity.test.ts`), and its safe schema
  refuses `!!js/function`, `!!js/regexp` and `!!js/undefined`. Never use js-yaml 3's `load`.
- **Loads everywhere.** js-yaml 3 is CommonJS, so it is a default import (`import yaml from 'js-yaml'`):
  Node's ESM loader, which Playwright's test files use, gives a CommonJS package no named exports.
  The boundary test loads the steering front matter in Node to keep it that way.
- **Hostile input.** The web app parses text other people wrote: `parseSteeringContent` cuts its
  input at `MAX_STEERING_FILE_BYTES` (256 KiB) itself.
- **Two EARS linters.** `lintEarsRequirements` (`ears.ts`, the desktop EARS panel) and `lintEars`
  (`grammar/spec/ears.ts`, the agent's checkpoint) disagree on purpose until the owner picks the
  reference one; `src/__tests__/ears-linters.test.ts` records where.

## The spec editor

The editor schema and the lossless Markdown codec of collaborative specs are in
[`@nexgile/spec-editor`](../spec-editor/README.md) (SPC-15). Its corpus holds the spec samples of
this package's tests and the output of its templates.

## Adding a rule

Write it here, in the file it belongs to, with a test next to the others in `src/__tests__/` (or
`src/grammar/__tests__/` for the grammar). A test here imports only this package. A test that
needs the disk or `@nexgile/shared` (for example one that calls `createSpec`) goes in
`packages/shared/src/specs/__tests__/`. Export a new name from `src/index.ts` when the desktop app
should reach it through `@nexgile/shared/specs` too.

## Size

`Bun.build({ entrypoints: ['packages/spec-model/src/index.ts'], target: 'browser' })` on Bun 1.3.10:
68,896 bytes unminified (2026-11-29). The grammar (`src/grammar/index.ts`, with `zod`) and the
steering front matter (with `js-yaml`) are separate entries, so a page that needs only the spec
types and EARS does not load them.

## Commands

```bash
bun test packages/spec-model
cd packages/spec-model && bun run typecheck
```
