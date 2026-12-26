# E5. Specs and workflows

Test scenarios for issues #36 to #44. See [README.md](README.md) for how to run them and what each result means.

## #36 [E5-1] Spec type, storage, Specs panel, "+" to start and Review button

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Specs are stored in `.nexgile/specs/<name>/` as `requirements.md` (feature) or `bugfix.md` (bug), plus `design.md` and `tasks.md` (KR-65).
- A Specs panel in the sidebar lists the workspace's specs (KR-18).
- A spec can be started from the panel "+" or with "Spec" in chat, choosing Feature or Bug (KR-66).
- Spec documents show a floating "Review" button (KR-73).
- A `#spec` context provider adds a spec to the prompt (KR-63).
- A built-in Spec agent is available next to the existing Default, Explore (plan) and Coding modes (KR-27).
- Every checklist row listed above (KR-65, KR-66, KR-73, KR-18, KR-27, KR-63) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 36.1 | Start a feature spec from the Specs panel "+"; Review button; Spec agent | requirements.md, design.md, tasks.md under .nexgile/specs/<name>/ | e2e specs › starts a feature spec… |
| 36.2 | Start a bug spec from chat; add it to another chat with #spec | bugfix.md written; #spec attaches the documents | e2e specs › starts a bug spec… |
| 36.3 | Corner: spec name with spaces, capitals, slashes or a leading dot | Kebab-cased; paths and hidden names refused | unit specs/storage › makes kebab-case… / rejects paths and hidden names |
| 36.4 | Corner: a spec with that name already exists; empty name | Refused with a message; a free name is suggested | unit specs/storage › refuses empty names and existing specs / finds a free name |
| 36.5 | Corner: spec folder missing a document | Listed with the missing document reported | unit specs/storage › detects the type from the files and reports missing docs |

**End-to-end tests (real app)**

- starts a feature spec from the Specs panel "+", lists it, shows its documents and reviews one (`e2e/specs.e2e.ts`)
- starts a bug spec from the chat with the Spec agent, then adds it to another chat with #spec (`e2e/specs.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/specs/__tests__/storage.test.ts` (13 tests): makes kebab-case folder names; rejects paths and hidden names; creates a feature spec with requirements.md, design.md and tasks.md (KR-65); creates a bugfix spec with bugfix.md instead of requirements.md; refuses empty names and existing specs; returns [] for a project without specs; lists spec folders by name with type, docs and task progress; detects the type from the files and reports missing docs; returns null for unknown or invalid names; finds a free name and deletes specs; records the flow on creation; Design-First lists design.md first with the chosen design layout; approves only the current document, reopens and binds sessions; gives specs made before workflows their type's default flow
- `packages/shared/src/specs/__tests__/mentions.test.ts` (7 tests): finds [spec:name] mentions once each, in order; is part of parseMentions; leaves text without spec mentions unchanged; adds the documents of a mentioned spec as context; reports missing specs; caps each document and the total, and defangs closing tags; tells the agent the flow, what is approved and which document is next
- `packages/app-ui/src/shared/__tests__/route-parser-specs.test.ts` (6 tests): route builders emit the specs prefix; specs is a compound route prefix; parses the bare specs route and the spec detail route; rejects malformed specs routes; round-trips route ⇄ navigation state; round-trips navigation state ⇄ panel key
- `packages/server-core/src/sessions/spec-request.test.ts` (10 tests): uses the first words without mentions or markup; creates a feature spec from the first message of a Spec agent session; creates a bugfix spec when the request is a bug; does nothing for other agents, later messages, hidden messages and spec mentions; formats the context for the agent; always starts a bugfix spec with bugfix.md, the fix design and the fix tasks; binds the session that writes a new spec, and a short approval reply approves the current document; does not treat feedback, or a reply to a question that asked for no review, as an approval; binds an existing spec mentioned in a spec-writing session; starts a feature spec with the quick flow (no gates) and asks for all three documents

## #37 [E5-2] Requirements-First and Design-First spec flows with approval gates

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Requirements-First flow: Requirements, then Design, then Tasks, with an approval gate before each next step (KR-67).
- Design-First flow, with a choice of High-Level or Low-Level design (KR-68).
- The agent does not move past a gate until the user approves.
- Every checklist row listed above (KR-67, KR-68) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 37.1 | Requirements-First: design.md locked until requirements are approved in chat | Agent does not move past the gate | e2e spec-workflows › Requirements-First… |
| 37.2 | Design-First with Low-Level design; Approve on the spec page | Unlocks requirements.md | e2e spec-workflows › Design-First… |
| 37.3 | Corner: reply that is feedback or a question, not an approval | Not treated as approval | unit flows › does not read feedback, questions or long replies as approvals |
| 37.4 | Corner: reopen an approved document | Later approvals withdrawn | unit flows › reopening withdraws later approvals |
| 37.5 | Corner: agent tries to write design.md before approval | Blocked by the spec gate | unit spec-gate.test.ts |

**End-to-end tests (real app)**

- Requirements-First: design.md is locked until the user approves requirements.md in the chat (KR-67) (`e2e/spec-workflows.e2e.ts`)
- Design-First: a Low-Level Design comes first, and Approve on the spec page unlocks requirements.md (KR-68) (`e2e/spec-workflows.e2e.ts`)

**Unit and integration tests**

- `packages/spec-model/src/__tests__/flows.test.ts` (10 tests): orders phases per flow; gates requirements-first: no design before requirements are approved; gates design-first with a design level; reopening withdraws later approvals; quick specs have no gates; round-trips through JSON and rejects junk; builds phase prompts; has HLD and LLD templates; reads short approvals as approvals; does not read feedback, questions or long replies as approvals
- `packages/shared/src/agent/core/__tests__/spec-gate.test.ts` (1 tests): blocks design.md until requirements.md is approved, even in Execute mode

## #38 [E5-3] EARS requirement templates

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Requirements are written in EARS form ("WHEN … THE SYSTEM SHALL …") from templates (KR-69).
- Every checklist row listed above (KR-69) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 38.1 | Requirements written in EARS form from templates | WHEN … THE SYSTEM SHALL … | e2e spec-workflows › writes requirements in EARS form… |
| 38.2 | Corner: criteria not in EARS form | Flagged | e2e spec-workflows + unit ears.test.ts |

**End-to-end tests (real app)**

- writes requirements in EARS form from templates and flags criteria that are not (KR-69) (`e2e/spec-workflows.e2e.ts`)

**Unit and integration tests**

- `packages/spec-model/src/__tests__/ears.test.ts` (9 tests): reads every pattern; rejects prose; keeps lower-case keywords inside a clause; strict form wants capital keywords; renders a pattern and every template parses as EARS; builds a requirements.md that parses back; flags non-EARS and lower-case criteria; new feature specs start from the EARS template and the agent prompt teaches EARS; the #spec context flags criteria that are not EARS

## #39 [E5-4] Analyze Requirements

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- An "Analyze Requirements" action reports inconsistencies, ambiguities and missing edge cases in a spec's requirements (KR-70).
- Every checklist row listed above (KR-70) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 39.1 | Analyze Requirements | Reports inconsistencies, ambiguities and missing edge cases | e2e spec-workflows › Analyze Requirements… |
| 39.2 | Corner: vague words (etc., TBD, and/or), conflicting SHALL/SHALL NOT, missing error cases | Each reported with a hint | unit analyze.test.ts |

**End-to-end tests (real app)**

- Analyze Requirements reports inconsistencies, ambiguities and missing edge cases (KR-70) (`e2e/spec-workflows.e2e.ts`)

**Unit and integration tests**

- `packages/spec-model/src/__tests__/analyze.test.ts` (8 tests): counts requirements and criteria; finds inconsistencies; finds ambiguities and EARS problems; finds missing edge cases; sorts errors first and numbers findings; is clean for a good document; reports an empty document; builds the agent prompt with the findings

## #40 [E5-5] Bugfix specs

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A Bug spec writes `bugfix.md` with current behaviour, expected behaviour, unchanged behaviour and root cause (KR-71).
- A bugfix spec also has `design.md` and `tasks.md`, as the spec layout in E5-1 defines (KR-65).
- Every checklist row listed above (KR-71) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 40.1 | Bug spec writes bugfix.md with current, expected, unchanged behaviour and root cause, plus design.md and tasks.md | As described | e2e spec-workflows › the Bug Fix agent writes a bugfix spec… |
| 40.2 | Corner: the regression test task runs before the fix | Tasks ordered so the failing test comes first | unit tasks-md › runs the fix and the regression guards in parallel after the failing test |

**End-to-end tests (real app)**

- the Bug Fix agent writes a bugfix spec: current, expected and unchanged behaviour, root cause (KR-71) (`e2e/spec-workflows.e2e.ts`)

**Unit and integration tests**

- `packages/spec-model/src/__tests__/bugfix.test.ts` (4 tests): template has the four sections and is flagged as unfinished; accepts a complete bugfix.md; reports missing sections and missing steps; bug tasks template runs the fix and the guard tests in parallel

## #41 [E5-6] Quick Spec and Sync Files

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Quick Spec creates a spec in one pass with no approval gates (KR-72).
- "Sync Files" marks tasks in `tasks.md` that are already implemented as complete (KR-72, KR-76).
- Every checklist row listed above (KR-72, KR-76) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 41.1 | Quick Spec writes all three documents in one pass | No approval gates | e2e spec-workflows › Quick Spec… |
| 41.2 | Sync Files ticks tasks the code already implements | Only implemented tasks ticked | e2e spec-workflows › Sync Files… |

**End-to-end tests (real app)**

- Quick Spec writes requirements, design and tasks in one pass without approval gates (KR-72) (`e2e/spec-workflows.e2e.ts`)
- Sync Files ticks the tasks the code already implements (KR-72, KR-76) (`e2e/spec-workflows.e2e.ts`)

**Unit and integration tests**

- `packages/spec-model/src/__tests__/sync.test.ts` (3 tests): asks about every unfinished leaf only; parses the verdict and drops unknown ids; marks implemented tasks and rolls parents up, never un-checking

## #42 [E5-7] Run spec tasks from tasks.md with live status and parallel waves

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- The user can run one task or "Run all Tasks" from `tasks.md` (KR-74).
- Task status in `tasks.md` updates live while tasks run.
- Tasks run in parallel waves from the dependency graph (KR-75), reusing the Conductor's `depends_on` and `max_parallel`.
- Execution reuses the Tasks Conductor (`packages/server-core/src/tasks/TaskRunner.ts`).
- Every checklist row listed above (KR-74, KR-75) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 42.1 | Run all Tasks in parallel waves with live status; run one task | tasks.md markers update live | e2e spec-workflows › runs tasks.md on the Tasks Conductor… |
| 42.2 | Corner: dependency cycle or unknown task reference in _Depends_ | Reported, nothing runs | unit tasks-md › reports unknown refs and cycles |
| 42.3 | Corner: checkboxes inside code fences; CRLF files | Ignored / line endings kept | unit tasks-md.test.ts |
| 42.4 | Corner: optional tasks | Skipped unless asked | unit run-plan › runs one task, and optional ones on request |
| 42.5 | Corner: a task of the run waits for an answer while another chat is open | The run's row in the chat list shows that something waits, the status bar's "+1 waiting for you" opens that chat, and the run's own chat says how far it is instead of offering Run again | e2e always-ask; unit sidebar-history-workstreams › a session whose sub-sessions are folded away, subtask-run-state |

**End-to-end tests (real app)**

- runs tasks.md on the Tasks Conductor: Run all Tasks in parallel waves with live status, and one task (KR-74, KR-75) (`e2e/spec-workflows.e2e.ts`)

**Unit and integration tests**

- `packages/spec-model/src/__tests__/tasks-md.test.ts` (12 tests): reads tasks, nesting, status, optional flag and metadata; nests flat numbered sub-tasks and generates ids for unnumbered tasks; ignores checkboxes inside code fences; is sequential without explicit deps; builds parallel waves from _Depends_; reports unknown refs and cycles; changes only the markers and rolls parents up; marks a parent in progress when a child starts; keeps CRLF line endings; clears queued and in-progress markers; runs all unfinished required leaves, or one task; runs the fix and the regression guards in parallel after the failing test
- `packages/shared/src/specs/__tests__/run-plan.test.ts` (3 tests): builds a valid Conductor graph with parallel waves for Run all Tasks; runs one task, and optional ones on request; slugs spec names
- `packages/server-core/src/specs/spec-task-runner.test.ts` (4 tests): runs all tasks in parallel waves and mirrors their status into tasks.md; runs one task, and stopping puts unfinished tasks back to to-do; refuses a run when nothing is left to do; maps run-log entries to statuses

## #43 [E5-8] Workflows: control-flow nodes, Pause/Resume, recipes and /workflow-run

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- The Conductor executes the control-flow node kinds route, loop, approval, map and aggregate. Today they are parsed but not executed (`packages/shared/src/tasks/schema.ts`).
- Bundled workflow recipes ship with the app, and a "Use workflows" control turns workflows on or off (KR-124).
- A Workflows view shows each run's step tree with Pause, Resume and Stop, and runs can be searched (KR-125). Today the Kanban board has subtasks and Stop, with no pause or resume.
- `/workflow-run` starts a workflow with `key="value"` inputs (KR-50). Today tasks take params but are started from the board.
- Every checklist row listed above (KR-50, KR-124, KR-125) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 43.1 | Bundled recipe from /workflow-run with key="value" inputs; Workflows view Pause/Resume/Stop and search | Works | e2e workflows |
| 43.2 | Control flow: when, route, loop, approval, map, aggregate | Each executes as specified | unit TaskRunner.control-flow.test.ts |
| 43.3 | Corner: approval gate waiting while the app restarts | Still waiting and can be approved after restart | unit TaskRunner.control-flow › a waiting gate survives a restart… |
| 43.4 | Corner: /workflow-run with a missing or wrongly typed input | Error reported, nothing started | unit workflows › reports parse and param errors… |
| 43.5 | Corner: "Use workflows" turned off | Runs refused | unit workflows › refuses to start runs while… |

**End-to-end tests (real app)**

- runs a bundled workflow recipe from /workflow-run and drives it in the Workflows view (`e2e/workflows.e2e.ts`)

**Unit and integration tests**

- `packages/server-core/src/tasks/TaskRunner.control-flow.test.ts` (18 tests): when: a false guard skips the node and its all_success dependents; the run still completes; when: a true guard over an upstream output lets the node run; route: runs the first matching branch, skips the other targets and their dependents, joins after; route: falls back to default when no branch matches; trigger rules: one_success runs after the first success; all_done runs after a failure; loop: re-runs in fresh sessions until `until` holds, carrying the previous reply; skips the else branch; loop: when max runs out, the else branch runs and the other dependents are skipped; loop: when max runs out without else, the node fails; approval: the run waits at the gate until approved, then continues; approval: reject fails the gate (run fails); on_reject: skip skips it (run completes); approval: `approval: true` on a session node gates its dispatch; approval: a waiting gate survives a restart and can be approved from a fresh runner; map: fans out one session per item, bounded by max_parallel, and lists the item replies; map: for_each over an upstream reply (one item per line); a failed item fails the map; aggregate: vote, majority and filter are deterministic over upstream replies; aggregate: majority without a majority fails; synthesize dispatches a session with the inputs; pause holds back new map items and loop iterations; resume continues them; stop cancels in-flight items; records the run params in the run log (shown and searched in the Workflows view)
- `packages/server-core/src/tasks/workflows.test.ts` (4 tests): starts a run from a /workflow-run command with typed params under a workflow orchestrator; reports parse and param errors without starting anything; refuses to start runs while "Use workflows" is off; lists workflows with their runs, searchable by name, status and params, and shows the step tree
- `packages/shared/src/tasks/workflows.test.ts` (20 tests): evaluates references as values, with functions and boolean constants; splices references inside string literals as text, escaping quotes; treats an unresolved reference as undefined; reports compile errors; turns list values into items; fills prompt locals; concat joins under headings; vote and majority count normalized answers; ties go to the first seen; filter keeps inputs by expression, default non-empty; recognizes the command; parses the id and quoted, bare and escaped values; reports malformed commands; checks and converts params against the declared ones; requires the fields each control-flow kind needs; checks expressions, route targets and reference params; makes route targets and loop else nodes depend on the node that picks them; folds the log into status, params, items and approvals; matches search terms against name, status and params; ship the three recipes and every one validates against the schema without errors or warnings; installs a recipe into the workspace tasks folder, refusing to overwrite
- `packages/shared/src/specs/__tests__/workflow-store.test.ts` (4 tests): locates spec documents on any platform separator; round-trips the state file; blocks writes past the current gate, for file tools and shell writes; opens the next gate on approval and never gates specs without a workflow or Quick Specs
- `packages/app-ui/src/renderer/components/workflows/__tests__/workflow-run-state.test.ts` (2 tests): offers Pause / Resume / Stop by status and liveness; formats params as key=value
- `packages/server-core/src/sessions/workflow-task-progress.test.ts` (3 tests): registers a workflow launch with workflowId and a zeroed agent count; increments the completed-agent count on workflow_agent_completed; resolves completion keyed on the wf_ run id (not just the Task ID)

## #44 [E5-9] Optional property-based tests generated from requirements

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- The user can choose to generate property-based tests from a spec's requirements (KR-77).
- Every checklist row listed above (KR-77) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 44.1 | Generate property-based tests from a spec's requirements | Tests written and runnable | e2e spec-property-tests |
| 44.2 | Corner: requirements with no testable property | Says so instead of writing empty tests | unit property-tests.test.ts |
| 44.3 | Corner: a .NET solution (`.slnx`, code in `src/`) with a `package.json` for its browser tests | The library of the code the spec names, else of most of the code: FsCheck, with the package for the test framework in use | unit property-tests.test.ts |

**End-to-end tests (real app)**

- generates property-based tests from a spec's requirements and shows their results (KR-77) (`e2e/spec-property-tests.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/specs/__tests__/property-tests.test.ts` (16 tests): reads requirements, user stories and multi-line acceptance criteria; accepts EARS lists directly under a heading and ignores non-EARS bullets there; classifies EARS patterns; restates each criterion as a universally quantified property; picks fast-check for JS/TS with the right package manager, Hypothesis for Python, proptest for Rust; takes the language of the files the spec names, else of most of the code, not the package.json beside it (#1797); writes properties.md for the spec and returns the agent prompt; explains what is missing; reads back the properties as written, not yet tested; reads the test and result the agent recorded; is included in the spec detail once properties.md exists
