# E2. IDE shell and editor

Test scenarios for issues #18 to #28. See [README.md](README.md) for how to run them and what each result means.

## #18 [E2-1] Code editor with tabs, split view, folding and "add selection to chat"

**Audit result:** ✅ Pass + new test. New e2e: unsaved edits vs. a change on disk (Keep my version / Reload), dirty tab asks before closing, binary files refused.

**Acceptance criteria**

- A Monaco or CodeMirror 6 editor with syntax highlighting, line numbers, folding, tabs, split view and save (KR-09). Today there are read-only Shiki viewers and a light `ShikiCodeEditor` based on `react-simple-code-editor`.
- Files open in the editor from the session file tree.
- An editor selection can be sent to chat with Cmd/Ctrl+L and Cmd/Ctrl+Shift+L (KR-26).
- A `#code` context provider adds the current selection to the prompt (KR-58).
- A `#current` context provider adds the active file to the prompt (KR-60).
- Chat can be opened in an editor tab, and tabs show live status dots (KR-40).
- Every checklist row listed above (KR-09, KR-26, KR-40, KR-58, KR-60) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 18.1 | Open a session file from the file tree; highlighting, line numbers, folding, tabs, split, save | All work; tab shows unsaved dot until saved | e2e editor |
| 18.2 | Ctrl+L / Ctrl+Shift+L with a selection; #code and #current | Selection chip in the focused chat / a new chat; provider blocks reach the model | e2e editor |
| 18.3 | Open a chat in an editor tab | Live status dot while working; layout survives restart | e2e editor |
| 18.4 | Corner: unsaved edits and the file changes on disk | Banner "changed on disk" with Reload from disk / Keep my version; Keep then Save asks before overwriting; Reload discards the edits | NEW e2e editor › unsaved edits survive a change on disk, a dirty tab asks before closing, binary files are refused |
| 18.5 | Corner: close a tab with unsaved edits | Asks to discard; Cancel keeps the tab and the edits | NEW e2e editor (same test) |
| 18.6 | Corner: binary or very large file | Shown as "binary" / "too large", never opened as text | NEW e2e editor (same test) + unit workbench-files › flags binary and oversized files |
| 18.7 | Corner: CRLF file and BOM | Saved back with the original line endings | unit workbench-files › writes back with the file's line endings |
| 18.8 | Corner: Ctrl+L with no chat open | Tells the user to open a chat first | i18n workbench.noChatForSelection (code path) |

**End-to-end tests (real app)**

- edits a session file in the editor and sends selections and files to chat (`e2e/editor.e2e.ts`)
- unsaved edits survive a change on disk, a dirty tab asks before closing, binary files are refused (KR-09 corner cases) (`e2e/editor.e2e.ts`)

**Unit and integration tests**

- `packages/app-ui/src/renderer/components/workbench/__tests__/workbench-state.test.ts` (10 tests): opens tabs after the active one, reuses an open tab and shows the workbench; activates the right neighbour when closing the active tab; splits right up to the group limit and un-splits when a group empties; moves tabs between groups and closes a resource everywhere; normalizes persisted state; starts hidden; shows a view, opening the workbench, and hides it when its button is chosen again; keeps the chosen view and its width in range across a reload; clamps the saved width to the room there is; grows when its chat-facing edge is dragged towards the chat, on either side
- `packages/server-core/src/handlers/__tests__/workbench-files.test.ts` (3 tests): reads UTF-8 text, strips a BOM and detects CRLF; flags binary and oversized files instead of returning their bytes; writes back with the file's line endings
- `packages/app-ui/src/renderer/lib/__tests__/chat-context.test.ts` (8 tests): finds known #tokens only, once each; appends context blocks covered by collapsed badges; uses a longer fence when the body contains one; expands pending items and providers, and reports empty providers; reads the word or quoted text after a token; pairs each token with its argument and keeps repeated tokens with different arguments; takes a following word only when it matches the pattern; passes the argument to the provider, reports missing arguments as empty and failures with their reason

## #19 [E2-2] Explorer view with git status

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- The explorer shows the folder tree with git status on each file (KR-10).
- Status updates live as files change, using the existing file watcher.
- Files open in the editor (E2-1) from the explorer.
- Every checklist row listed above (KR-10) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 19.1 | Explorer shows the folder tree with git status; folders first; .git hidden; ignored entries dimmed | As described | e2e explorer |
| 19.2 | Live: create, stage, commit, change in a closed folder, delete | Marks update without refresh | e2e explorer |
| 19.3 | Open files by click and Enter; keyboard tree navigation | Opens in the editor | e2e explorer |
| 19.4 | Corner: folder outside any git repository | Tree shown without status marks | unit explorer › reports a folder outside any repository |
| 19.5 | Corner: a conflicted file, a symlink, a huge folder | Conflict wins over other marks; symlink shown as its target; huge folder cut short with a note | unit explorer.test.ts |

**End-to-end tests (real app)**

- KR-10: the explorer shows the folder with git status, follows changes live and opens files (`e2e/explorer.e2e.ts`)

**Unit and integration tests**

- `packages/server-core/src/services/explorer/explorer.test.ts` (9 tests): lists folders first, in natural name order, hides .git and marks ignored entries; shows a symbolic link as what it points to; cuts a huge folder short; rejects a relative path; marks every changed file by its path relative to the folder; keys paths relative to a subfolder and leaves out changes outside it; reports a folder outside any repository; lets a conflict or a staged new file win over other changes to the same file; sorts folders before files
- `packages/app-ui/src/renderer/components/workbench/explorer/__tests__/explorer-tree.test.ts` (11 tests): shows only the folder itself until subfolders open; nests open folders, marking ones still loading, failed or cut short; is empty before the folder has loaded; marks every folder above a change, a conflict outranking other changes; normalizes the folder and finds paths under it; opens images, documents and archives in their preview, everything else in the editor; moves up and down, to the ends, and into an open folder; opens a closed folder with Right, closes an open one with Left, else goes to the parent; shows each session folder as a top-level folder, its entries nested under it; collapses a folder like any other, and marks one still loading or failed; moves between the folders with the keyboard

## #20 [E2-3] Search view: find and replace in files

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A user-facing search view finds text across the files of the session folder (KR-11).
- Replace in files is supported.
- Selecting a result opens the file at that line in the editor (E2-1).
- The search uses the bundled ripgrep. Today `packages/server-core/src/services/search.ts` uses ripgrep to search session content (JSONL files), not the user's project files.
- Every checklist row listed above (KR-11) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 20.1 | Find text across the session folder and replace in files | Results grouped by file; replace writes the files | e2e search-view |
| 20.2 | Select a result | Opens the file at that line | e2e search-view |
| 20.3 | Corner: match case, whole word, regex, invalid regex | Options honoured; invalid regex reported, not "no results" | unit text-search.test.ts |
| 20.4 | Corner: regex replace with capture groups and newlines; CRLF and multi-byte text; files that start with a byte order mark (UTF-8 from Visual Studio, UTF-16) | Expanded and byte-exact, the mark stays | unit text-search.test.ts |
| 20.5 | Corner: file changed since the search, or has unsaved edits in the editor | That match is not touched | unit text-search.test.ts |
| 20.6 | Corner: ignored files (.gitignore), git's own and sensitive files, paths outside the folder or through a symlink | Skipped / refused; other files that start with a dot (`.github`, `.nexgile/specs`) are searched | unit text-search.test.ts |
| 20.7 | Corner: result caps and cancel | Stops and says so | unit text-search.test.ts |

**End-to-end tests (real app)**

- finds and replaces text in the session folder (`e2e/search-view.e2e.ts`)

**Unit and integration tests**

- `packages/server-core/src/services/text-search.test.ts` (20 tests): splits on commas outside braces and normalizes; is case-insensitive by default and honours match case, whole word and regex; reports an invalid regular expression instead of no results; counts columns in UTF-16 units after multi-byte text and a BOM; applies include and exclude globs relative to the folder; respects .gitignore, skips hidden and sensitive files and a session folder's own data; stops at the result and file caps and says so; stops when cancelled; shows what each match would be replaced with, expanding regex groups; replaces every match byte-exactly, keeping CRLF and multi-byte text; expands capture groups in regex mode, case-insensitively, and can insert newlines; previews without writing (dry run); replaces one picked match, or every match in picked files, and only those; does not touch a match that moved or changed since the search; skips files with unsaved edits in the editor; refuses files outside the folder, through .. or a symlink, and sensitive files; accepts an allowed folder and rejects files, relative and disallowed paths; keeps paths inside the folder; searches every folder, says which folder each file is in, and shares the caps; replaces in the folder that holds each picked file, and everywhere when nothing is picked

## #21 [E2-4] Source Control view with AI commit messages

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A Source Control view lists changed files (KR-12). Today only the branch name and PR chip appear in the chat header.
- Users can stage and unstage changes, commit, create and switch branches, and sync with the remote.
- An AI-generated commit message in Conventional Commits format can be filled in from the staged changes (KR-21).
- Every checklist row listed above (KR-12, KR-21) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 21.1 | List changes, stage, AI commit message, commit, branch, sync | All work against a real repo and remote | e2e source-control › KR-12 / KR-21… |
| 21.2 | Plain folder | Initialize a repository and make the first commit | e2e source-control › KR-12: initializes a repository… |
| 21.3 | Corner: detached HEAD, repo without commits, renames, binary files, conflicts | Shown correctly | unit source-control.test.ts |
| 21.4 | Corner: discard unstaged changes | Tracked files revert, untracked deleted, staged work kept | unit source-control.test.ts |
| 21.5 | Corner: very large diff for the AI commit message | Cut to fit; reply cleaned into Conventional Commits | unit source-control.test.ts |

**End-to-end tests (real app)**

- KR-12 / KR-21: lists changes, stages, writes an AI commit message, commits, branches and syncs (`e2e/source-control.e2e.ts`)
- KR-12: initializes a repository in a plain folder and makes its first commit (`e2e/source-control.e2e.ts`)

**Unit and integration tests**

- `packages/server-core/src/services/source-control/source-control.test.ts` (13 tests): reads branch headers, staged, unstaged, renamed, untracked and conflicted entries; reports a detached HEAD and a repository without commits; accepts repository-relative paths and rejects ones that leave the repository; explains a folder outside a repository and initializes one there; lists changes, stages and unstages files, and commits the staged ones; shows renames with their old name, and flags binary files; discards unstaged changes: tracked files revert, untracked files are deleted, staged work stays; serializes concurrent changes to one repository; creates, lists and switches branches, including before the first commit; publishes a branch, pushes and pulls commits, and fetches remote branches; builds the prompt from the staged changes only; cuts a very large diff; cleans model replies into Conventional Commits messages

## #22 [E2-5] Run and Debug with the Debug Adapter Protocol (Node and Python first)

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A Run and Debug view starts a debug session with F5 (KR-13).
- Debugging uses the Debug Adapter Protocol, with Node and Python supported first.
- Breakpoints, stepping, call stack and variable inspection work for both.
- Every checklist row listed above (KR-13) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 22.1 | F5 debugs a Node script: breakpoint, call stack, variables, stepping, output | Works | e2e debug › debugs a Node script… |
| 22.2 | Python with debugpy | Works | e2e debug › debugs a Python script… (skips when debugpy is not installed) |
| 22.3 | Corner: adapter not installed / program exits before the breakpoint | Readable error / session ends cleanly | unit dap-client / debug-session.integration |

**End-to-end tests (real app)**

- debugs a Node script: breakpoint, call stack, variables, stepping and output (`e2e/debug.e2e.ts`)
- debugs a Python script with debugpy: breakpoint, call stack, variables, stepping and output (`e2e/debug.e2e.ts`)

**Unit and integration tests**

- `packages/server-core/src/debug/__tests__/dap-client.test.ts` (7 tests): numbers requests and resolves each with its own response, in any order; rejects with the adapter message when a request fails; uses the formatted error body when there is no message; times out requests that get no answer; delivers events and waits for a named one; answers reverse requests (unsupported by default); fails pending requests when the adapter goes away, and refuses new ones
- `packages/server-core/src/debug/__tests__/dap-protocol.test.ts` (8 tests): encodes a message with its byte length; reads several messages from one chunk; reassembles a message split byte by byte, including multi-byte characters; keeps a partial message until the rest arrives; accepts extra headers and any header case; skips a header without a length and a malformed body, staying in sync; sends framed messages and receives parsed ones; reports close once, when the input ends or on close()
- `packages/server-core/src/debug/__tests__/debug-session.integration.test.ts` (6 tests): stops at a breakpoint, shows the stack and variables, steps, evaluates and runs to the end; pauses a running program, adds breakpoints while running, and stops it; restarts with the same configuration and breakpoints; debugs TypeScript with type stripping; reports a program that cannot start; stops at a breakpoint, expands variables, steps and runs to the end
- `packages/server-core/src/debug/__tests__/launch-configs.test.ts` (8 tests): reads JSON with comments and trailing commas, keeping strings intact; keeps node and python launch configurations and fills in folder variables; reads a folder's .vscode/launch.json, and reports one it cannot parse; picks the debugger by file type and fills ${file} variables; knows which Node versions strip TypeScript types; uses the configured Node and adds type stripping for TypeScript; finds a Python with debugpy, or explains what to install; looks for the configured interpreter and the folder's virtualenv first
- `packages/server-core/src/debug/__tests__/node-adapter.test.ts` (12 tests): launches node with the inspector, connects and signals initialized; fails launch when node cannot start; resumes past the start pause unless stopOnEntry; sets breakpoints by URL and replaces a file's previous ones; reports a breakpoint stop with the stack, scopes and expandable variables; maps stepping and reports step and pause stops; evaluates in the selected frame, or globally, and reports exceptions; lets Node exit when the program finishes and reports exited and terminated; kills the program on disconnect; matches a file by its file URL or plain path; matches without regard to case on case-insensitive systems; turns script URLs into paths, and internals into null
- `packages/app-ui/src/renderer/components/workbench/__tests__/debug-store.isolated.ts` (6 tests): keys sessions by chat session; toggles breakpoints, kept sorted and unique; sends breakpoint changes to running sessions only; selects the first frame with a file on a stop and reports where it stopped; joins chunked program output into lines and drops color codes; runs the active file, or the chosen launch configuration with ${file} filled in

## #23 [E2-6] Command palette, Quick Open and Go to line

**Audit result:** ✅ Pass (Linux). Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates"

**Acceptance criteria**

- Cmd/Ctrl+Shift+P opens a command palette that lists the app's actions (KR-14). Today `cmdk` is used only inside pickers.
- The palette includes the actions defined in `packages/app-ui/src/renderer/actions/definitions.ts`.
- Cmd/Ctrl+P opens Quick Open to find and open files (KR-15).
- Go to line moves the editor cursor to a given line (KR-15).
- Every checklist row listed above (KR-14, KR-15) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 23.1 | Ctrl+Shift+P palette lists app actions and runs them; Ctrl+P Quick Open; Go to line | Works | e2e command-palette |
| 23.2 | Corner: fuzzy matching and ranking | Best match first | unit fuzzy-match / quick-open-files |
| 23.3 | A file name in an answer that several files have (`Program.cs`), and part of a path (`Ordering.API/Program.cs`) | The name opens Quick Open with these files to choose from; the part of a path opens the one file whose path goes through it | e2e chat-file-links, unit linked-file |

**End-to-end tests (real app)**

- runs actions, opens files and goes to a line from the palette (`e2e/command-palette.e2e.ts`)

**Unit and integration tests**

- `packages/app-ui/src/renderer/components/app-shell/__tests__/quick-open-files.test.ts` (2 tests): joins with the folder's own separators; lists every folder of a multi-root session under the folder's name (E2-10)
- `packages/app-ui/src/renderer/lib/__tests__/fuzzy-match.test.ts` (8 tests): matches characters in order, ignoring case and spaces; matches everything with an empty query; returns the positions of the best alignment; scores consecutive and word-start matches above scattered ones; prefers matches in the file name and gives positions in the whole path; falls back to the whole path, and uses it when the query has a slash; ranks file-name matches, then score, then shorter paths; is fast enough for Quick Open on a large repository

## #24 [E2-7] Status bar with branch, problems, agent and sandbox state

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A status bar shows the current file, git branch, problem count and agent status (KR-16). Today the chat header shows folder, branch and PR, and there is no status bar.
- It shows the sandbox and network state from E1-3 (KR-132).
- Every checklist row listed above (KR-16) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 24.1 | Status bar shows branch, problems, agent state, current file and cursor, sandbox state | Updates live | e2e status-bar |
| 24.2 | Corner: folder that is not a git repo; sandbox off | Branch hidden; sandbox shows off | unit status-bar-state.test.ts |

**End-to-end tests (real app)**

- KR-16 / KR-132: shows branch, problems, agent state, file and cursor, and the sandbox state (`e2e/status-bar.e2e.ts`)

**Unit and integration tests**

- `packages/app-ui/src/renderer/components/app-shell/__tests__/status-bar-state.test.ts` (5 tests): puts a pending approval first, then working, then a failed turn; tells on, off, unavailable and refusing apart; shows a path relative to the working directory, else the file name; handles Windows paths, ignoring the drive letter case; names common languages and capitalizes the rest
- `packages/app-ui/src/renderer/lib/__tests__/editor-status.test.ts` (7 tests): counts problems across files, errors first; drops a file's problems when it reports none or closes; keeps each reporter's problems for a file apart (the editor and language servers); knows the folder the problems are for; notifies listeners and keeps the snapshot stable between changes; tracks the focused editor's file and cursor; only that editor clears it; hands a requested position to the editor that opens the file, once

## #25 [E2-8] Markdown Review mode for .md files and specs, with edit in place

**Audit result:** ✅ Pass (Linux). Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates"

**Acceptance criteria**

- `.md` files and spec documents open in a review mode (KR-22).
- The user can comment on passages and send all comments to the agent in one batch (KR-22).
- The user can highlight text in a document and have the agent change it in place in the file ("Edit with Claude", CW-12). Today annotations work only on assistant replies (`packages/ui/src/components/annotations/*`).
- Every checklist row listed above (CW-12, KR-22) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 25.1 | Review a .md file, comment on passages, send all comments at once | One message with every comment | e2e markdown-review |
| 25.2 | Edit with the agent in place | Only the selected passage changes in the file | e2e markdown-review |
| 25.3 | Corner: the passage moved or changed before the edit lands | Located again or reported | unit markdown-review.test.ts |

**End-to-end tests (real app)**

- KR-22, CW-12: review a .md file, send all comments in one batch, and have the agent edit a passage in place (`e2e/markdown-review.e2e.ts`)
- KR-22: a .md tab in the editor switches to Review and sends comments to the focused chat (`e2e/markdown-review.e2e.ts`)

**Unit and integration tests**

- `packages/app-ui/src/renderer/lib/__tests__/markdown-review.test.ts` (8 tests): accepts Markdown documents and specs, case-insensitively, on any platform; sends every comment with its passage in one message; asks for an in-place edit of just the selected passage; quotes multi-line text; collapses whitespace, treats block boundaries as spaces, and maps characters back; does not insert a space inside a block split into several text nodes; finds every occurrence of a quote; keeps comments per file and notifies subscribers

## #26 [E2-9] Import VS Code settings and keybindings

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- The user can import settings and keybindings from a local VS Code install (KR-07).
- Imported keybindings apply through the customizable keybindings from E13-1.
- Every checklist row listed above (KR-07) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 26.1 | Import settings and keybindings from a local VS Code | Applied in the editor, terminal and shortcuts | e2e vscode-import |
| 26.2 | Corner: VS Code not installed; JSON with comments and trailing commas | Says nothing found / parses | unit vscode-import.test.ts |
| 26.3 | Corner: imported key also used by an app shortcut (e.g. Ctrl+Shift+D) | The user's editor binding wins while the editor has focus | e2e vscode-import (fixed 2ac5640) |

**End-to-end tests (real app)**

- imports VS Code settings and keybindings, and they apply in the editor, terminal and shortcuts (`e2e/vscode-import.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/vscode-import/__tests__/vscode-import.test.ts` (10 tests): knows each platform's user folders; finds installs with settings, keybindings, extensions and named profiles; converts VS Code keys to app hotkeys per platform; sorts bindings into app shortcuts, editor keybindings and skipped ones; maps to actions added by later features once the app has them; knows the code editor commands; imports supported settings and reports the rest; maps themes and zoom; writes editor-settings.json and keybindings.json, and a second import does not duplicate; imports only what was chosen and reports unreadable files
- `packages/shared/src/editor-settings/__tests__/format.test.ts` (12 tests): checks types, ranges and enums; checks the language servers list (#28); reads JSONC, keeps valid settings and reports the rest; reports invalid JSON and non-objects; parses VS Code override keys; layers language blocks over top-level settings; maps VS Code names onto Monaco editor and model options; keeps the app defaults when nothing is set; trims trailing whitespace and final newlines and adds one; reads auto save with defaults; maps terminal.integrated.* to xterm options; updates, resets, imports and refuses to overwrite a broken file

## #27 [E2-10] Multi-root workspaces (more than one folder per session)

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A session can have more than one folder (KR-20). Today each session has one working directory.
- Agent file tools, the explorer, search and source control work across every folder in the session.
- Every checklist row listed above (KR-20) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 27.1 | Session with two folders: agent tools, Explorer, Search, Quick Open, Source Control | Work across both | e2e multi-root |
| 27.2 | Corner: same folder added twice; folder removed later | Deduplicated / dropped cleanly | unit additional-directories / session-folders |
| 27.3 | Corner: sandbox with several folders | All folders writable, nothing else | unit multi-root-sandbox.test.ts |

**End-to-end tests (real app)**

- KR-20: a session works in two folders: agent tools, Explorer, Search, Quick Open and Source Control (`e2e/multi-root.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/sessions/__tests__/additional-directories.test.ts` (2 tests): writes them to the header (home-relative) and reads them back; leaves sessions without extra folders as they were
- `packages/server-core/src/sessions/session-folders.test.ts` (3 tests): keeps existing folders once each, tells the agent and the windows, and saves; refuses a folder that does not exist, changing nothing; drops an extra folder the new working directory contains
- `packages/protocol/src/__tests__/session-folders.test.ts` (3 tests): tells a folder from a sibling that starts the same; keeps absolute extra folders that add something, once each, in order; lists every folder, primary first, and finds the one holding a path
- `packages/shared/src/sandbox/__tests__/multi-root-sandbox.test.ts` (3 tests): keeps the extra folders writable, read when asked (so changes apply to the next command); gives the Claude SDK sandbox every session folder to write in; restarts the Claude query only when the folders change

## #28 [E2-11] LSP client with diagnostics, Problems panel and #problems

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A Language Server Protocol client shows diagnostics in the editor.
- A Problems panel lists diagnostics across the workspace (KR-24).
- A `#problems` context provider adds the current problems to the prompt (KR-56).
- The problem count appears in the status bar (E2-7).
- Every checklist row listed above (KR-24, KR-56) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 28.1 | TypeScript error: squiggle, status bar count, Problems view, jump, fix, #problems | All update | e2e problems |
| 28.2 | Python with Pyright, errors in files that are not open | Listed | e2e problems |
| 28.3 | Corner: language server missing or crashes | Editor keeps working; the Problems view says why, and "Start again" starts it without closing the file | e2e problems, unit lsp-units / lsp-manager.integration |
| 28.4 | F12 on a name of another file, Shift+F12, hover | The other file opens with the name selected; the list has the uses in files that are not open, with their text | e2e language-features |
| 28.5 | F2: rename used in open and closed files | Open files change and stay unsaved; closed ones are changed and saved with their line ends, and a message says how many | e2e language-features |
| 28.6 | Corner: F2 where nothing can be renamed; one of the files cannot be read or changed | The reason is shown, no file changes | e2e language-features, unit language-features |
| 28.7 | Format Document, and format on save, in a language whose server formats | Formatted with the file's tab size | e2e language-features |
| 28.8 | Cloud workspace: a definition in the image's own libraries | Not offered: the editor could not open it | unit editor-services |
| 28.9 | Corner: the agent, a command or Git changes files that no tab holds | Servers that leave the watching to the editor (gopls) are told within seconds; outdated errors go | unit lsp-manager.integration |
| 28.10 | Corner: a server that first loads the project's libraries (Kotlin, Java) | Gets up to five minutes for its first answer; the Problems view says that it starts | by hand |
| 28.11 | Corner: a repository with thousands of problems in hundreds of files, reported one file after the other | The window keeps answering; the counts follow in steps; the list draws its first 200 rows and more as it is scrolled | unit editor-status, problems-view |
| 28.12 | Corner: a file in a language without a server, such as C# | The Problems view says that no language server checks it; "Add a language server" opens Settings, Editor, which shows how | unit language-unserved, by hand with csharp-ls |
| 28.13 | Corner: packages restored while a server runs that reads them only at its start; "Restart" in the Problems view | The server ends and starts again, what it had reported goes, and the new errors come | unit lsp-manager.integration, language-unserved |
| 28.14 | Corner: Shift+F12 and F2 in TypeScript or JavaScript that no `tsconfig.json` or `jsconfig.json` speaks for (Playwright tests beside a .NET solution) | The uses in closed files are listed and renamed too; problems of files that nobody opened are not shown | unit loose-files, lsp-manager.integration |

**End-to-end tests (real app)**

- a TypeScript error: squiggle, status bar, Problems view, jump to it, fix it, and #problems (`e2e/problems.e2e.ts`)
- Python with Pyright: errors in files that are not open are listed too (`e2e/problems.e2e.ts`)
- definition, uses, rename and format reach files that are not open (`e2e/language-features.e2e.ts`)

**Unit and integration tests**

- `packages/server-core/src/lsp/__tests__/lsp-manager.integration.test.ts` (6 tests): reports a type error, follows edits, and clears it when fixed; opens .tsx files as TypeScript React; stops a server once its last file closes, and when the window goes away; reports errors in files that are not open (workspace diagnostics); reports a missing program as an error status for the folder; reports a server that crashes
- `packages/server-core/src/lsp/__tests__/lsp-units.test.ts` (15 tests): matches responses to requests and reports errors; times out unanswered requests; delivers notifications and answers server requests; fails pending requests when the stream ends; finds offsets by line and column, clamped to the line; applies edits in order, and whole-text replacements; converts positions to 1-based and maps severities, codes and tags; turns file URIs into paths and back; answers configuration sections from nested settings; has TypeScript and the first Python server found on PATH; runs a folder's own TypeScript only when the folder is trusted; says how to install a Python server when none is found; adds servers from the settings, which can replace a built-in one; reports a custom command that is not installed; matches files by language or extension, and names the language the server expects
- `packages/app-ui/src/renderer/lib/__tests__/problems-context.test.ts` (7 tests): is registered as a chat context provider; writes one line per problem, relative to the folder; counts errors, warnings and files, and caps the list; adds the current problems to a message with #problems; reports #problems as empty when there are none; groups by file, files with errors first, problems by position; filters by severity and by text in the message, file, source or code
