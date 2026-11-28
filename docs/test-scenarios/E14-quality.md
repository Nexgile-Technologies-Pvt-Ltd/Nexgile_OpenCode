# E14. Code health, tests, quality budgets and intent

Test scenarios for issues #90 to #93. See [README.md](README.md) for how to run them and what each result means.

## #90 [E14] Split SessionManager.ts and other large modules

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- `packages/server-core/src/sessions/SessionManager.ts` (10,458 lines on `f9cb588`) is split into smaller modules with no change in behaviour.
- Other large modules are identified and split the same way.
- `bun run typecheck:all` and the existing test suite pass after each split.
- Verified in the desktop app on macOS, Windows and Linux.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 90.1 | SessionManager.ts, BrowserPaneManager, ClaudeAgent, PiAgent and config storage split into modules | Behaviour unchanged: the whole unit and e2e suites pass | Full unit suite + full e2e suite (this audit run) |

**Unit and integration tests**

- `apps/electron/src/main/__tests__/session-persistence.test.ts` (8 tests): should use createdAt, not lastMessageAt, when building StoredSession; createdAt and lastMessageAt should be independent values; falls back to DEFAULT_MODEL when connection is null and session has no model; uses session model when available regardless of connection; uses connection defaultModel when session has no model; should clear llmConnection and connectionLocked when connection is orphaned; should preserve valid llmConnection; should not touch sessions without llmConnection

## #91 [E14] Make the full test suite pass and add Electron end-to-end tests to CI

**Audit result:** 🔧 Fixed. CI did not install bubblewrap, socat, xdotool, a keyring or Chromium, so several e2e tests could not run there; added. `bun run lint` failed with 13 errors on main; now 0 errors. GitHub Actions runners still never start (org setting, Sweety TODO).

**Acceptance criteria**

- Full `bun test` passes. Baseline on `f9cb588`: 6,730 passed, 16 skipped, 45 failed.
- Cross-file interference is fixed: `BrowserCDP` (30 failures) and `startWebuiHttpServer` (6) pass when run alone but fail in the full run.
- The inherited failures in `BrowserPaneManager` (7) and `refreshConnectionRuntime` (1), which also fail on upstream commit `1627c43`, are fixed.
- Playwright-for-Electron end-to-end tests run in CI on macOS, Windows and Linux.
- These end-to-end tests are where each checklist row is marked ✅ (report section 8, "Done when").

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 91.1 | Full unit suite passes | Green | `bun run test` |
| 91.2 | Electron e2e suite runs in CI | Runs on Linux, macOS, Windows | .github/workflows/test.yml |
| 91.3 | Corner: CI Linux runner lacks the tools some e2e tests need | They install now (bubblewrap, socat, xdotool, keyring, Chromium) | FIXED this audit: .github/workflows/test.yml |
| 91.4 | GitHub Actions starts a runner | Jobs run | Not verifiable here: runners never start (org Actions/billing setting, Sweety TODO) |
| 91.5 | Corner: `bun run lint` on main | No errors | FIXED this audit: 13 lint errors cleared |

**End-to-end tests (real app)**

- sets up a custom OpenAI-compatible endpoint, chats with it, and keeps the chat after a restart (`e2e/chat.e2e.ts`)

## #92 [E14] Accessibility and performance budgets

**Audit result:** 🔧 Fixed. The keyboard-only chat flow flaked in the full run: Escape did not always close the search palette. Escape now closes it from the input. Axe and performance budgets pass.

**Acceptance criteria**

- Accessibility targets for the desktop app are defined and checked.
- Performance budgets are defined and checked in CI.
- Verified in the desktop app on macOS, Windows and Linux.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 92.1 | Main screens have no serious or critical axe violations | None | e2e accessibility › main screens… |
| 92.2 | Core chat flow from the keyboard alone | Works | e2e accessibility › the core chat flow works from the keyboard alone |
| 92.3 | Corner: Escape in the search palette while a tooltip is still open | Palette closes on the first Escape | FIXED this audit: e2e accessibility › the core chat flow works from the keyboard alone (was flaky in the full run) |
| 92.4 | Runtime performance budgets; bundle budgets | Within budget | e2e performance + unit check-bundle-budgets.test.ts |

**End-to-end tests (real app)**

- main screens have no serious or critical accessibility violations (`e2e/accessibility.e2e.ts`)
- the core chat flow works from the keyboard alone (`e2e/accessibility.e2e.ts`)
- stays within the runtime performance budgets (`e2e/performance.e2e.ts`)

**Unit and integration tests**

- `scripts/__tests__/check-bundle-budgets.test.ts` (4 tests): lists the module script, modulepreloads and stylesheets, not inline scripts or icons; reads the real build when present; passes within budget and fails over it; fails when a lazy-only module is in startup code

## #93 [KR-33] Smart intent detection (question vs action)

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Decide whether Nexgile Code needs explicit intent detection, schedule it in a phase if so, and record the decision on this issue.
- If yes: the app tells a question apart from an action request before the agent acts (KR-33).
- Verified in the desktop app on macOS, Windows and Linux.
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 93.1 | A question gets the "answer rather than act" reminder; a request to act gets none; the feature can be turned off | As described; the permission mode never changes (as in Claude Code: since 2026-11-27 a question no longer drops Auto or Bypass permissions to Ask for the turn) | e2e intent (KR-33); unit turn-intent.test.ts › keeps the permission mode the person set, in every mode |
| 93.2 | Corner: words inside code blocks, quotes, links; a bare "?"; curly apostrophes | Ignored / weak signal / handled | unit intent.test.ts |
| 93.3 | Corner: retry | Same answer kept on retry | unit turn-intent.test.ts › keeps the request's answer on a retry |
| 93.4 | Corner (QA 2026-11-10 F4): Markdown Review comment batch, "address", "Label: please change…", a lead-in ("In the project folder, create…"), a dot in a file name (qa-report.xlsx) | Read as an action; Review requests carry the app's `intent: 'action'` hint | unit intent.test.ts, turn-intent.test.ts; e2e markdown-review |

**End-to-end tests (real app)**

- tells the agent to answer a question, keeps the permission mode, and can be turned off (KR-33) (`e2e/intent.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/agent/__tests__/intent.test.ts` (6 tests): reads a question: ${JSON.stringify(message)}; reads an action: ${JSON.stringify(message)}; leaves unclear: ${JSON.stringify(message)}; ignores words inside code blocks, quotes and links; treats a bare question mark as a weak question that changes nothing; handles curly apostrophes
- `packages/server-core/src/sessions/turn-intent.test.ts` (8 tests): answers a question: reminder, message marked once; keeps the permission mode the person set, in every mode; leaves an action request alone; does nothing when the setting is off, for slash commands, hidden messages or unattended sessions; leaves a project's thread or coordinator to judge the person's words itself; takes the app's hint instead of reading the message; keeps the request's answer on a retry; does not mark hidden messages
- `packages/app-ui/src/renderer/event-processor/handlers/__tests__/user-message-intent.test.ts` (4 tests): marks the user message by its backend id; finds the optimistic bubble the renderer still shows; leaves the state untouched when the message is unknown or already marked; is routed by the event processor
- `packages/shared/src/agent/__tests__/turn-classifier.test.ts` (13 tests): rates small talk as trivial chat; rates short factual questions as trivial questions; rates explanations and code questions as routine questions; rates requests to change code as substantial agentic actions; tells polite requests to act from questions; rates hard problems as hard; rates requests for information (smart intent detection reads them as questions) as routine; raises the rating for code, error output, long and multi-step messages; reads a short confirmation in light of the previous reply; treats pushback on the previous reply as demanding; uses the intent detection the host already ran; never rates a message with attachments as trivial; assumes work to do for messages it cannot read
