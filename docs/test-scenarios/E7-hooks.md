# E7. Hooks

Test scenarios for issues #49 to #54. See [README.md](README.md) for how to run them and what each result means.

## #49 [E7-1] Hook file format and Hooks panel, compatible with automations.json

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A hook file format with version, trigger, matcher, action, timeout, enabled and confirm fields, like Kiro's `.kiro/hooks/<id>.json` (KR-79).
- A Hooks panel in the sidebar lists hooks (KR-18).
- Existing `automations.json` files keep working (`packages/shared/src/automations/*`).
- Every checklist row listed above (KR-79, KR-18) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 49.1 | Hook files created, listed, toggled and run from the Hooks panel; automations.json keeps working | As described | e2e hooks |
| 49.2 | Corner: an invalid hook file next to valid ones | Valid ones load; the invalid one is reported | unit hooks/storage › loads valid files and reports invalid ones (lenient) |
| 49.3 | Corner: saving an invalid hook or id | Refused | unit hooks/storage › refuses to save invalid hooks or ids |

**End-to-end tests (real app)**

- hook files are created, listed, toggled and run from the Hooks panel; automations.json keeps working (`e2e/hooks.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/hooks/__tests__/schema.test.ts` (9 tests): lists every trigger with a label, and the blocking ones; accepts the full Kiro-style format; applies defaults: version, name from id, enabled, timeout; clamps the timeout and accepts boolean confirm and matcher lists; ignores unknown keys; reports readable messages; validates tool matchers: categories, @mcp and regexes; builds ids from names; serialises with version first and round-trips
- `packages/shared/src/hooks/__tests__/storage.test.ts` (7 tests): lists project hooks of an untrusted folder but never runs them; trusting the folder turns them on; runs global hooks whatever the project folder; loads valid files and reports invalid ones (lenient); loads nothing without a hooks folder; saves a valid hook, picks free ids, toggles and deletes; refuses to save invalid hooks or ids; appends runs and reads them back per hook, newest first
- `packages/shared/src/hooks/__tests__/automations-compat.test.ts` (7 tests): covers every agent event; maps agent events to hook triggers; maps prompt → agent and script → shell, not webhooks; converts a tool automation into valid hook files; drops matchers of non-tool triggers and reports events without a trigger; lists agent-event entries only and marks converted ones; returns nothing without a valid automations.json
- `packages/app-ui/src/renderer/components/hooks-panel/__tests__/hook-format.test.ts` (3 tests): parses labels, Label=value pairs and drops duplicates; round-trips through the one-line text; take spec name matchers and explain themselves
- `packages/app-ui/src/shared/__tests__/route-parser-hooks.test.ts` (5 tests): route builders; hooks is a compound route prefix; parses the list and detail routes; rejects unknown scopes and incomplete detail routes; round-trips route ⇄ state ⇄ key

## #50 [E7-2] Agent-event hooks that run actions and can block

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Prompt Submit hooks run actions and can block the prompt (KR-80). Today `UserPromptSubmit` exists as a type, but agent events "never run actions" (`apps/electron/resources/release-notes/next.md`).
- Agent Stop hooks run actions (KR-81).
- Session Start hooks run actions (KR-82).
- Pre Compaction and Post Compaction hooks run actions (KR-83). Today `PreCompact` exists as a type but cannot run actions.
- Pre Tool Use hooks run actions, can block the tool call, and match read, write, shell, web, spec and `@mcp` tools (KR-84). Today there is only the internal permission pipeline (`packages/shared/src/agent/core/pre-tool-use.ts`).
- Post Tool Use hooks run actions (KR-85).
- A shell-command action adds its output to the agent's context, and a non-zero exit blocks the step (KR-88).
- Every checklist row listed above (KR-80, KR-81, KR-82, KR-83, KR-84, KR-85, KR-88) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 50.1 | Prompt Submit, Agent Stop, Session Start, Pre/Post Compaction, Pre/Post Tool Use hooks | Run their actions; output added to context; Pre Tool Use and Prompt Submit can block | e2e agent-event-hooks |
| 50.2 | Corner: shell action exits non-zero | Blocks the step | e2e agent-event-hooks + unit agent-hooks/runtime |
| 50.3 | Corner: action exceeds its timeout | Killed and reported | unit hooks/runner.test.ts |
| 50.4 | Corner: tool category matching (read, write, shell, web, spec, @mcp) | Matches the right tools only | unit hooks/matcher.test.ts |
| 50.5 | Corner: a project hook is changed while a chat is open, then approved again | The edit alone changes nothing for the chat; once approved, the chat runs the new version, in the old one's place | unit hooks/hooks-approved-mid-session.test.ts |

**End-to-end tests (real app)**

- agent-event hooks run their actions, add output to the context and block prompts and tool calls (`e2e/agent-event-hooks.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/agent-hooks/__tests__/runtime.test.ts` (5 tests): matches trigger, enabled flag and tool patterns; adds shell output and agent prompts to the context (KR-88, KR-80); blocks a prompt or tool call on a non-zero exit and stops there (KR-80, KR-84, KR-88); turns agentStop / postToolUse failures and agentStop prompts into a follow-up (KR-81, KR-85); never blocks session start or compaction (KR-82, KR-83)
- `packages/shared/src/agent-hooks/__tests__/sources.test.ts` (3 tests): loads agent-event hooks from the hook files, skipping other triggers and invalid files; reads a custom agent's hooks, with Kiro-style aliases; runs shell hooks through the hook-file runner with the event as NEXGILE_* variables (KR-88)
- `packages/shared/src/agent/__tests__/agent-event-hooks-claude.test.ts` (2 tests): passes the result to the hooks and returns their output as additionalContext; runs on failed calls too, and stays quiet without output
- `packages/shared/src/hooks/__tests__/runner.test.ts` (8 tests): runs through the shell in the project root and captures output; a non-zero exit blocks and keeps stderr; passes NEXGILE_* event context; runs in a relative cwd and reports a missing one; refuses agent actions; resolves relative file paths and only passes NEXGILE_* extras; returns enabled hooks of the trigger whose matcher matches; builds history records
- `packages/shared/src/hooks/__tests__/matcher.test.ts` (10 tests): maps Claude SDK tool names; maps Pi's lowercase tool names; recognises spec tools by name, with or without the session prefix; knows MCP servers, not session tools; matches categories, any, @mcp and @mcp.<server>; falls back to a regex on the raw and canonical names; matches file globs relative to the project root; matches tool matchers for tool triggers; matches everything without a matcher, and ignores matchers of other triggers; match spec names by glob; empty matches every spec

## #51 [E7-3] File Create / Save / Delete hook triggers with glob matchers

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Hooks can trigger on File Create, File Save and File Delete (KR-86).
- Each file trigger takes a glob matcher.
- Every checklist row listed above (KR-86) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 51.1 | File Create, Save, Delete hooks with globs | Run only for matching files | e2e file-hooks |
| 51.2 | Corner: burst of saves to one file | Debounced | unit file-hook-dispatcher.test.ts |
| 51.3 | Corner: the person saves a matching file in the editor | No hook runs: PostFileCreate, PostFileSave and PostFileDelete are the agent's own edits, as the form and the starter hooks say; a FileChanged hook in hooks.json runs on any change | unit hooks/gallery.test.ts and hook-format.test.ts |

**End-to-end tests (real app)**

- File Create, Save and Delete hooks run for files matching their globs (`e2e/file-hooks.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/file-events/__tests__/file-hook-dispatcher.test.ts` (3 tests): runs File Create / Save / Delete hooks whose glob matches, with the file in NEXGILE_FILE_PATH; starts an agent session for agent actions, and does not loop while it works on the file; skips ignored files
- `packages/shared/src/file-events/__tests__/project-file-watcher.test.ts` (4 tests): reports create, save and delete; treats an atomic rename-over save as a save, and debounces bursts; skips node_modules and ignored paths; accepts explicit notifications for paths fs.watch missed
- `packages/server-core/src/sessions/file-hooks.test.ts` (2 tests): watches a project root only while it has file hooks; never fires on app data in a workspace folder

## #52 [E7-4] Pre/Post spec-task hook triggers

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Hooks can trigger before and after a spec task runs (KR-87).
- Every checklist row listed above (KR-87) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 52.1 | Pre and Post Task Execution hooks around each spec task | Run in order | e2e spec-task-hooks |

**End-to-end tests (real app)**

- KR-87: Pre and Post Task Execution hooks run around each spec task (`e2e/spec-task-hooks.e2e.ts`)

**Unit and integration tests**

- `packages/server-core/src/specs/spec-task-hooks.test.ts` (8 tests): adds Pre Task command output and agent prompts to the task prompt, with the task in the env; a failing Pre Task command stops the task before its session starts; runs Post Task hooks after a task is done: commands with the status, agent prompts in the task session; runs Post Task hooks for a failed task, with the status; stopping the run while a Pre Task hook runs starts no session; names the task in NEXGILE_* variables; leaves the prompt alone without hook output; a gate can change the prompt, and a removed gate no longer runs

## #53 [E7-5] confirm options on Stop hooks

**Audit result:** ✅ Pass (Linux). Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates"

**Acceptance criteria**

- A Stop hook can include a `confirm` block with options, as Kiro does (KR-90).
- Every checklist row listed above (KR-90) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 53.1 | Agent Stop hook with a confirm block | User picks an option before it runs | e2e hook-confirm |
| 53.2 | Hook form sets the question and options | Saved in the hook file | e2e hook-confirm |
| 53.3 | Corner: user dismisses the question | Hook does not run | unit agent-hooks/confirm.test.ts |

**End-to-end tests (real app)**

- KR-90: Agent Stop hooks ask with options before they run (`e2e/hook-confirm.e2e.ts`)
- KR-90: the hook form sets the question and options of an Agent Stop hook (`e2e/hook-confirm.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/agent-hooks/__tests__/confirm.test.ts` (7 tests): fills in the default question and option; are held back when the turn ends; the others run; run with the chosen option once the user picked it; only ask on Agent Stop; other triggers run straight away; pass the choice to agent prompts and shell commands; loads confirm from the hook file and runs it with NEXGILE_CONFIRM_VALUE, recording the run; turns a failing command into a follow-up for the agent
- `packages/app-ui/src/renderer/event-processor/handlers/__tests__/hook-confirm.test.ts` (1 tests): adds the card, then updates it in place
- `packages/server-core/src/sessions/hook-confirm.test.ts` (5 tests): runs the hook with the chosen option and reports the result on the card; skips without running anything; sends an agent action to the agent with the choice filled in; asks the agent to fix what a failing command reports; fails the card when the hook is gone, and rejects unknown options and cards
- `packages/ui/src/components/chat/__tests__/turn-utils-hook-confirm.test.ts` (1 tests): keeps the finished turn complete (not interrupted) and shows the card as a system row

## #54 [E7-6] Starter hook gallery

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A gallery of starter hooks the user can add, including the Kiro examples: security scan, i18n sync, test coverage and Figma check (KR-93).
- Every checklist row listed above (KR-93) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 54.1 | Starter hooks added from the gallery and run (security scan, i18n sync, test coverage, Figma check) | Added as hook files and run | e2e starter-hooks |

**End-to-end tests (real app)**

- KR-93: starter hooks are added from the gallery and run (`e2e/starter-hooks.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/hooks/__tests__/gallery.test.ts` (5 tests): has the Kiro examples: security scan, i18n sync, test coverage and Figma check; every starter is a valid hook file with a unique id and a known category; matches the files each starter is meant for; uses the cmd.exe spelling of NEXGILE_* variables on Windows; includes Agent Stop starters that ask first (E7-5)
