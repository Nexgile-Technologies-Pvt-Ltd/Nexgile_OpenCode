# E13. Keybindings, layout, notifications, logs, installers, feedback

Test scenarios for issues #83 to #89. See [README.md](README.md) for how to run them and what each result means.

## #83 [E13-1] User-customizable keybindings

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Users can change the shortcut of any action and the change persists (KR-17).
- Overrides load from config. Today `userOverrides` in `packages/app-ui/src/renderer/actions/registry.tsx` (line 23) is marked "future: load from config".
- All 26 actions in `packages/app-ui/src/renderer/actions/definitions.ts` can be rebound.
- Every checklist row listed above (KR-17) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 83.1 | Rebind New Chat, keep it after restart, hand edits apply live, reset | As described | e2e keybindings |
| 83.2 | Corner: invalid JSON in keybindings.json | Reported; the file is never overwritten | unit storage.test.ts › refuses to overwrite a file with invalid JSON |
| 83.3 | Corner: chords, modifier-only, unknown keys; AZERTY layouts | Rejected / matched by physical key so Cmd+A never fires Cmd+Q | unit format.test.ts › rejects chords… + unit hotkeys.test.ts › matches letters by character so AZERTY… |
| 83.4 | Corner: a shortcut of one letter, a digit, a sign, Space, Enter, Backspace or an arrow, alone or with Shift (#1807) | It holds outside text fields; in a message, the code editor and every other field the key writes as always, and the recorder says so | e2e keybindings › a shortcut of one letter… + unit hotkeys.test.ts › writesInTextFields |

**End-to-end tests (real app)**

- rebinds New Chat, keeps it after a restart, applies hand edits live, and resets to the default (`e2e/keybindings.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/keybindings/__tests__/format.test.ts` (19 tests): lowercases and orders modifiers as mod, ctrl, alt, shift; maps platform modifier aliases onto mod/ctrl/alt; accepts named keys, aliases and VS Code scan codes; rejects chords, modifier-only, unknown and multiple keys; removes line and block comments and trailing commas but not string contents; keeps escaped quotes inside strings; treats an empty file as no entries; reports invalid JSON and non-arrays without entries; skips malformed items with an issue and keeps the rest; rebinds with the last positive entry; unbinds with "-command" or an empty key; lets a positive entry win over a removal in either order (VS Code rebind idiom); reports invalid keys and ignores them; replaces every entry for the command and keeps the others as written; writes a VS Code style removal when unbinding; drops the command on reset; throws on an invalid key; round-trips through the parser; converts canonical hotkeys
- `packages/shared/src/keybindings/__tests__/storage.test.ts` (5 tests): has no overrides when the file is missing; writes, reads back, unbinds and resets a binding; keeps entries it does not manage, including ones for unknown commands; refuses to overwrite a file with invalid JSON; creates an empty file on demand
- `packages/app-ui/src/renderer/actions/__tests__/hotkeys.test.ts` (12 tests): uses Cmd for mod on macOS and Ctrl elsewhere; requires exact modifiers; distinguishes Control from Command on macOS and folds ctrl into mod elsewhere; matches punctuation and shifted digits by physical key; matches letters by character so AZERTY Cmd+A never triggers a Cmd+Q binding; matches Option+letter on macOS although the character changes; ignores modifier-only presses; records canonical hotkeys; records a hotkey that then matches the same key press; formats keycaps per platform; treats ctrl as mod off macOS; every action (including the Editor ones) has a canonical (or no) default hotkey, so all can be rebound and reset
- `packages/app-ui/src/renderer/actions/__tests__/keybinding-context.test.ts` (5 tests): sets menuOpen=true when dismissible stack has open layers; sets menuOpen=true when island dialog overlay is open; sets menuOpen=false when no overlay is open; sets terminalFocus when the key is typed inside the integrated terminal; keeps shell keys for the shell and lets the terminal toggle and macOS ⌘ shortcuts through

## #84 [E13-2] Movable side bar and panels

**Audit result:** ✅ Pass (Linux). Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates"

**Acceptance criteria**

- The side bar can be moved, for example from left to right, and panels can be moved (KR-19). Today the layout is resizable but the side bar position is fixed.
- Every checklist row listed above (KR-19) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 84.1 | Move the sidebar, panels and the editor; layout survives restart | As described | e2e layout (title-bar overlap result owned by the "Fix the 13 UI gap candidates" thread) |
| 84.2 | Corner: invalid saved side; moving past either end | Falls back to the default / no-op | unit layout.test.ts › … falls back to the default for an invalid value + unit panel-stack-move.test.ts › does nothing past either end… |

**End-to-end tests (real app)**

- moves the sidebar, panels and the editor, and keeps the layout after a restart (`e2e/layout.e2e.ts`)

**Unit and integration tests**

- `packages/app-ui/src/renderer/atoms/__tests__/layout.test.ts` (2 tests): reads the saved sidebar side, and falls back to the default for an invalid value; toggles each side and persists it
- `packages/app-ui/src/renderer/atoms/__tests__/panel-stack-move.test.ts` (4 tests): moves a panel one place left or right and keeps it focused; does nothing past either end or for an unknown panel; moves to a target index and keeps ids and proportions; pure helpers: target index and clamped move
- `packages/app-ui/src/renderer/atoms/__tests__/panel-stack-lanes.test.ts` (5 tests): keeps insertion order for new panels; implicit navigation updates focused panel route; pushPanel afterIndex inserts immediately after the given panel; reconcile focuses by focusedIndex first when duplicate routes exist; reconcile no-op keeps focused index target with duplicate routes
- `packages/app-ui/src/renderer/components/app-shell/__tests__/shell-layout.test.ts` (7 tests): keeps the default arrangement: sidebar, list, panels, editor; mirrors with the sidebar on the right: panels left of the list and sidebar; orders columns with CSS flex order so content panels (order 0) stay in stack order; places the editor on either side of the panels; does not join the list to a panel when the editor sits between them; finds the edge columns when the sidebar or list is hidden; validates and flips sides

## #85 [E13-3] Notification types: needs input, success, failure

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Separate OS notifications for "needs your input" (Action Required), success and failure (CW-68, KR-39). Today `apps/electron/src/main/notifications.ts` notifies about new messages while unfocused, plus a dock badge.
- Each type can be turned on or off on its own (KR-39).
- Every checklist row listed above (CW-68, KR-39) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 85.1 | Separate notifications for needs input, success and failure; each can be switched off | As described | e2e notifications (CW-68, KR-39) |
| 85.2 | Corner: an earlier error followed by a successful answer | Success (only the end of the chat counts) | unit session-notification.test.ts › only looks at the end of the chat… |
| 85.3 | The window is closed (the app stays in the tray), or shows another workspace: a chat waits, finishes or fails | The same notification, sent once by the main process; a click opens a window on that chat | e2e notifications › with the window closed a chat still says… |

**End-to-end tests (real app)**

- notifies separately for needs input, success and failure, and each type can be switched off (CW-68, KR-39) (`e2e/notifications.e2e.ts`)
- with the window closed a chat still says that it waits or finished, and a click opens it (`e2e/notifications.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/config/__tests__/notification-types.test.ts` (3 tests): turns every type on unless it was explicitly turned off; recognises only the three types; switches each type on its own, and the master switch gates all of them
- `packages/app-ui/src/shared/__tests__/session-notification.test.ts` (8 tests): is a success when the turn ends on an answer; is a failure when the turn ends on an error, even after tool output; needs input when the turn ends on a plan or a sign-in request; only looks at the end of the chat: an earlier error does not make a later answer a failure; treats an empty chat as a success; names the tool, the app, the source or the server that waits; shows the error of a failure, else the last answer, cut to a hundred characters; falls back to general words for a chat without a name and a turn without text
- `apps/electron/src/main/__tests__/windowless-notifications.test.ts` (5 tests): says that the chat finished, with the answer as plain text; says that the chat failed, with the error; says that the agent waits for a permission or an answer; leaves the notification to the window that shows the workspace; is silent for a helper chat of the app, and for events that end nothing
- `apps/electron/src/main/__tests__/notifications-routing.isolated.ts` (3 tests): routes notification navigation to resolved client target when resolver is provided; falls back to workspace-targeted navigation when resolver is not provided; opens a window on the chat when none shows its workspace, and on the page of a project

## #86 [E13-4] Export a chat to Markdown

**Audit result:** ✅ Pass (Linux). Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates"

**Acceptance criteria**

- A chat can be exported to a Markdown file (KR-30). Today export produces a JSON bundle.
- Every checklist row listed above (KR-30) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 86.1 | Export a chat with its tool calls to Markdown | File written; confirmation shown | e2e export-markdown (KR-30) (Windows confirmation result owned by the "Fix the 13 UI gap candidates" thread) |
| 86.2 | Corner: results containing backticks; untitled chat; unsafe title characters | Fenced safely; sensible default name; safe file name | unit markdown-export.test.ts |

**End-to-end tests (real app)**

- exports a chat, with its tool calls, to a Markdown file from the session menu (KR-30) (`e2e/export-markdown.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/sessions/__tests__/markdown-export.test.ts` (6 tests): writes a title, metadata, and the conversation under speaker headings; shows tool calls as collapsible blocks with input and result, and can leave them out; cuts long tool results and fences results that contain backticks; keeps errors, plans and notices, and drops hidden, queued and status messages; handles an untitled chat; makes a safe, readable file name

## #87 [E13-5] Output panel for MCP and hook logs, log export and update status

**Audit result:** ✅ Pass (Linux). Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates"

**Acceptance criteria**

- An output panel shows MCP server logs and hook logs (KR-117). Today logs go to `main.log` and `source_test` gives diagnostics.
- An "Export logs" command creates a debug zip, and log folders are easy to find (KR-133).
- Update status ("Setting up workspace") shows inside the task, not only in Settings (CW-22).
- Toggle Developer Tools and What's New keep working (KR-133; both exist today).
- Every checklist row listed above (CW-22, KR-117, KR-133) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 87.1 | MCP server logs and hook runs in the Output panel | Shown per channel | e2e output-panel › KR-117… |
| 87.2 | Export logs to a debug zip | Zip with secrets redacted | e2e output-panel › KR-133… (Windows confirmation result owned by the "Fix the 13 UI gap candidates" thread) |
| 87.3 | Update status inside the task after an update | Shown | e2e output-panel › CW-22… |
| 87.4 | Corner: credentials in log lines; huge logs | Redacted; file rotated past the size cap | unit store.test.ts › redacts credentials… / rotates the file to .1 past maxFileBytes |

**End-to-end tests (real app)**

- KR-117: MCP server logs and hook runs show in the Output panel (`e2e/output-panel.e2e.ts`)
- KR-133: Export logs writes a debug zip and the log folders are listed (`e2e/output-panel.e2e.ts`)
- CW-22: the first launch after an update shows the update status inside the task (`e2e/output-panel.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/output-logs/__tests__/store.test.ts` (14 tests): keeps lines per channel, oldest first, with increasing seq; splits multi-line messages and drops blank lines; caps the in-memory buffer and supports afterSeq and limit; writes JSON lines to output-<channel>.log and reloads them in a new process; batches writes until flush when a delay is set; rotates the file to .1 past maxFileBytes; clear empties memory and disk; notifies subscribers and survives a throwing listener; redacts credentials before keeping or writing a line; goes to the store set with setOutputLogStore; emits complete lines across chunks and the tail on end; redacts common credential shapes and keeps the rest; describes webhook, script and prompt runs; logs into the hooks channel with the automation id as source
- `packages/app-ui/src/renderer/pages/settings/__tests__/output-panel.test.ts` (5 tests): appends only newer lines and caps the list; filters by source, text and problems only; lists sources sorted and unique; formats a line for Copy; formats sizes
- `apps/electron/src/main/__tests__/diagnostics.test.ts` (7 tests): lists .log, rotated .log.1 and .jsonl files sorted, and skips the rest; zips the log groups with secrets redacted, plus system-info.json and README.txt; writeDebugZip saves a timestamped zip in the target folder; lists workspaces and sources without URLs, headers or credentials; uses local date and time; uses the Downloads folder Electron reports; falls back to <home>/Downloads when Electron reports the home folder
- `packages/app-ui/src/renderer/components/app-shell/update-status/__tests__/task-update-status.test.ts` (4 tests): shows nothing when there is no update activity; shows "Setting up workspace" first on the launch after an update; shows download progress, ready to restart, and installing; shows "Updated to" after setup until dismissed for that version
- `packages/shared/src/mcp/__tests__/mcp-pool-output-logs.test.ts` (2 tests): logs connect, stderr lines (redacted) and disconnect for a stdio source; logs a failed connection as an error
- `packages/shared/src/hooks/__tests__/output-log.test.ts` (4 tests): describes a successful shell run with its output; warns on a non-zero exit and errors on a timeout; describes agent actions and the matched file or tool; names the spec task of task trigger runs (E7-4)

## #88 [E13-6] Installers for every desktop platform and architecture

**Audit result:** ✅ Pass (Linux) / 🖐 Manual. Installers on macOS/Windows and signing secrets are Sweety TODOs.

**Acceptance criteria**

- macOS: decide on a universal or x64 build for Intel Macs, next to arm64 (KR-01). The builder lists x64, but release notes 0.10.1 say Intel builds were dropped.
- Windows: ARM64 installers and system-wide installs, next to the per-user x64 NSIS installer (KR-02).
- Linux: deb and rpm packages and ARM64 builds, next to the AppImage x64; the deb includes an AppArmor profile (KR-03).
- Linux is supported on Ubuntu, Debian, Fedora, Arch and Mint (KR-03).
- All installers are signed where the platform supports it (E0-5) (CW-02).
- Every checklist row listed above (CW-02, KR-01, KR-02, KR-03) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 88.1 | Installers for every platform and architecture (deb, rpm, pacman, AppImage, dmg, NSIS) | Built with complete metadata | unit installers.test.ts (23 tests) + e2e installed-package (with NEXGILE_E2E_APP_EXECUTABLE) |
| 88.2 | Corner: release missing a platform or with a wrong-architecture Linux feed | Publishing refused | unit installers.test.ts › refuses to publish a release that lacks… / refuses a Linux feed that lists another architecture's files… |
| 88.3 | Install and update on macOS and Windows; signed packages | Works | Manual on macOS/Windows (not testable from Linux CI here); also needs signing secrets (Sweety TODO) |

**End-to-end tests (real app)**

- the installed package is the packaged app for this machine and knows its format (`e2e/installed-package.e2e.ts`)
- chats through the installed app without writing into the install folder (`e2e/installed-package.e2e.ts`)
- updates itself in the package format it was installed with (`e2e/installed-package.e2e.ts`)

**Unit and integration tests**

- `scripts/__tests__/installers.test.ts` (23 tests): builds the installers of every platform, one architecture per build job; lets Windows users install for themselves or for everyone; ships only the target architecture's bundled uv and Bun; installs Linux packages to a folder without spaces, named "Nexgile Code" in the menu; names Linux packages nexgile-code with complete dependencies and the AppArmor profile; has an AppArmor profile that allows user namespaces for the installed app only; builds every platform and architecture on a native runner; installs the Linux packaging tools and keeps every package; refuses to publish a release that lacks a platform, architecture or Linux format, or unsigned checksums; names the Linux feed the way electron-updater looks for it; prepares one release from the six builds; refuses a Linux feed that lists another architecture's files, and a missing format; updates a feed after a package was signed in place; serves Linux packages and signatures with their media types; names files and folders per architecture; downloads native programs that exist for each target; rejects a packaged app whose native programs are for another architecture; needs the release key for a Linux release build; reads the key fingerprint from gpg output; signs the .rpm in place and checks it${passphrase ? ' (key with a passphrase)' : ''}; does nothing without a key; signs SHA256SUMS so `gpg --verify` accepts it with the published key; installs the ${arch} AppImage, not a package listed before it
- `scripts/__tests__/electron-builder-config.test.ts` (4 tests): ${platform}: the platform files list does not make electron-builder package the whole source tree; names installers the way the feed, the install scripts and docs expect; signs macOS with the hardened runtime and keeps signing settings out of the file; publishes to the Nexgile update feed

## #89 [E13-7] In-app feedback button

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A user-facing feedback button in the app (CW-23). Today only a `send_developer_feedback` agent tool exists.
- Every checklist row listed above (CW-23) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 89.1 | Send feedback from the sidebar button with diagnostics | Posted to the endpoint | e2e feedback › sends feedback… (CW-23) |
| 89.2 | Corner: no endpoint, endpoint refuses or is unreachable | Saved locally and explained | e2e feedback › without a feedback endpoint… + unit feedback.test.ts › keeps the saved copy and explains… |
| 89.3 | Corner: empty or oversized message | Rejected | unit feedback.test.ts › rejects an empty or oversized message… |

**End-to-end tests (real app)**

- sends feedback from the sidebar button to the feedback endpoint, with diagnostics (CW-23) (`e2e/feedback.e2e.ts`)
- without a feedback endpoint, feedback is saved on this computer, and diagnostics can be left out (CW-23) (`e2e/feedback.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/feedback/__tests__/feedback.test.ts` (7 tests): trims the message and keeps a known category; rejects an empty or oversized message and unknown categories; adds diagnostics, with the open chat, only when the user agreed; prefers the environment, falls back to config, and ignores non-http values; saves a copy and posts the record to the endpoint; keeps the saved copy and explains when the endpoint refuses or is unreachable; only saves when no endpoint is set
