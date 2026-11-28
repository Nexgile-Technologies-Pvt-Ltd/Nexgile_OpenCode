# E3. Terminal

Test scenarios for issues #29 to #32. See [README.md](README.md) for how to run them and what each result means.

## #29 [E3-1] Integrated PTY terminal per session with #terminal context

**Audit result:** ✅ Pass + new test. New e2e: the shell exits with a code, Enter starts a new one in the same folder.

**Acceptance criteria**

- Each session has an integrated terminal built on `node-pty` and `xterm.js`, starting in the session folder.
- A `#terminal` context provider adds terminal output to the prompt (KR-55).
- Every checklist row listed above (KR-55) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 29.1 | Terminal per session in the session folder; run commands; #terminal | Output reaches the prompt | e2e terminal |
| 29.2 | Corner: the shell exits (`exit`) | Shows the exit code, keeps the output; Enter starts a new shell in the same folder | NEW e2e terminal › a shell that exits says so, and Enter starts a new one in the same folder |
| 29.3 | Corner: #terminal with a very long output | Capped by lines and characters | unit terminal-manager › caps the context… |
| 29.4 | Corner: session deleted | Its shells are closed | unit terminal-manager › closes all of a deleted session… |

**End-to-end tests (real app)**

- opens a terminal in the session folder, runs commands, and adds its output with #terminal (`e2e/terminal.e2e.ts`)
- a shell that exits says so, and Enter starts a new one in the same folder (KR-55 corner case) (`e2e/terminal.e2e.ts`)

**Unit and integration tests**

- `apps/electron/src/main/__tests__/terminal-manager.test.ts` (21 tests): starts one shell per session in the session folder and reattaches to it; streams output to views in batches and replays the screen to a view that opens later; forwards input and resizes to the shell; reports the exit, keeps the output, and restarts in the same folder; kills the shell on close and on closeAll, and ignores late events from a replaced shell; returns the recent output as plain text for #terminal; lists a session's terminals, shell first, and reports list changes; runs a task with its own spawn and finds it while it runs; opens a task view without starting a shell, and restart re-runs the command; stops a task but keeps its tab and output, forcing a stuck process; waits for a started process to settle; closes all of a deleted session's terminals; requires a session id; drops output cleared from the screen and joins wrapped rows; serializes the screen for replay; caps the context by characters as well as lines; uses the override, then the platform default; starts the default terminal profile (#32), unless NEXGILE_TERMINAL_SHELL overrides it; builds the shell environment; prefers the working directory, then the session folder, then home; passes every event through
- `packages/app-ui/src/renderer/lib/__tests__/terminal-context.test.ts` (4 tests): is registered as a chat context provider; turns the terminal's output into a context item; attaches nothing without a terminal or output; reads the message's session terminal when the message is sent
- `packages/app-ui/src/renderer/atoms/__tests__/terminal-dock.test.ts` (3 tests): shows the selected tab while it exists, else the shell; finds the dev servers the agent just started; keeps each session's list and selection

## #30 [E3-2] Agent dev servers in named terminals

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- When the agent starts a long-running command such as a dev server, it runs in a named terminal "Nexgile: <command>" (KR-45).
- If that command is already running, the existing terminal is reused.
- The agent and the user can list running dev servers, check their output and stop them.
- This replaces or builds on the existing background shell snippets that can be followed and stopped (0.15.0).
- Every checklist row listed above (KR-45) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 30.1 | Agent starts a dev server | Runs in a named terminal "Nexgile: <command>"; reused when already running; listable, readable, stoppable | e2e dev-servers |
| 30.2 | Corner: a stuck process on Stop | Forced to stop | unit terminal-manager › stops a task… |

**End-to-end tests (real app)**

- KR-45: the agent runs a dev server in a named terminal, reuses it, and both sides can list, read and stop it (`e2e/dev-servers.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/dev-servers/__tests__/tool.test.ts` (12 tests): names terminals "Nexgile: <command>", on one line and cut when long; recognizes the tool under its MCP name; parses requests and tells read-only actions apart; binds a host to a session; needs the desktop app; starts a command and returns its first output; says when it reused a running terminal; requires a command to start; lists the session's dev servers; reads output by id, by command, or of the only running server; stops a running server and leaves a stopped one alone; reports host failures as tool errors
- `apps/electron/src/main/__tests__/dev-servers.test.ts` (9 tests): runs a command line in the platform shell; runs the command through the default terminal profile (#32); uses the default terminal profile, and its shell inside the sandbox when it is POSIX; starts a command in a named terminal and returns its first output; reuses the terminal of a command that is already running in the same folder; runs the command in the session sandbox when it is on; refuses when the sandbox is required but missing, and rejects a missing folder; lists dev servers (not the shell), reads their output and stops them; disposes a deleted session's sandbox

## #31 [E3-3] Terminal command timeout setting

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Settings include a timeout for agent terminal commands (KR-44).
- A command that runs past the timeout is stopped, and the agent is told it timed out.
- Every checklist row listed above (KR-44) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 31.1 | A command running past the timeout set in Settings | Stopped; the agent is told it timed out | e2e command-timeout |
| 31.2 | Corner: 0 = no limit; out-of-range values; agent asks for a shorter timeout | No limit / clamped / shorter kept | unit command-timeout + terminal-command-timeout |
| 31.3 | Corner: run_in_background commands | Not limited | unit claude-command-timeout.test.ts |

**End-to-end tests (real app)**

- KR-44: a terminal command that runs past the timeout set in Settings is stopped and the agent is told (`e2e/command-timeout.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/agent/core/__tests__/command-timeout.test.ts` (12 tests): uses the stored seconds, null for off (0), and the 2-minute default otherwise; accepts whole seconds from 1 to the Claude foreground maximum; sets the limit when the agent asked for no timeout, in each backend unit; caps a longer timeout and keeps a shorter one; replaces a timeout that is not a positive number; leaves background commands, other tools and the switched-off setting alone; formats the limit in words; says the command timed out, was stopped, and how to get more time; recognises both backends' timeout messages; knows when the app set or lowered the timeout; appends the note only to a timeout the app caused; kills the command at the timeout and reports it in the form the note looks for
- `packages/shared/src/config/__tests__/terminal-command-timeout.test.ts` (3 tests): reads the default, a stored limit, and "off"; bad stored values fall back to the default; persists a limit and "off" in config.json, and rejects values outside 1–600 seconds; persists a profile, switches back to Automatic, and ignores unknown ids
- `packages/shared/src/agent/__tests__/claude-command-timeout.test.ts` (3 tests): stops a command the CLI auto-backgrounded at its timeout and tells the model; adds the reason when the CLI killed the command itself; leaves background commands, user-backgrounded ones, normal results and other tools alone

## #32 [E3-4] Windows terminal profiles: PowerShell, cmd, Git Bash, WSL

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- On Windows, agent commands and the integrated terminal use the default terminal profile, chosen from PowerShell, cmd, Git Bash and WSL (KR-43).
- WSL is supported. Today Git Bash and PowerShell are supported (`packages/shared/src/agent/powershell-validator.ts`, Git Bash path setting) and WSL is not.
- Every checklist row listed above (KR-43) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 32.1 | Default profile from Settings for agent commands and new terminals | Used | e2e terminal-profiles (Linux shells) |
| 32.2 | PowerShell, cmd, Git Bash, WSL on Windows | Each works | Manual on macOS/Windows (not testable from Linux CI here) |

**End-to-end tests (real app)**

- KR-43: agent commands and new terminals use the default terminal profile from Settings (`e2e/terminal-profiles.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/terminal/__tests__/profiles.test.ts` (17 tests): finds PowerShell, PowerShell 7, Command Prompt, Git Bash and WSL; lists only what is installed; prefers the Git Bash path from Settings, then the per-user install; finds pwsh.exe on PATH (case-insensitive variable name); finds bash, zsh, sh and pwsh; macOS terminals start login shells; returns the chosen profile when installed, null for Automatic or a missing shell; knows the profile ids; POSIX shells take the command after -c; PowerShell gets the command base64-encoded, with UTF-8 output and the exit code passed on; cmd.exe and WSL read the command from an environment variable; appends to WSLENV once; runs the command unchanged in another POSIX shell; passes the exit status through; leaves Git Bash commands alone (the host already is Git Bash); switches off MSYS path conversion and passes cmd/WSL commands in the environment; quotes words for bash; names the shell and its syntax
- `packages/shared/src/agent/core/__tests__/shell-profile-pretooluse.test.ts` (4 tests): Claude: wraps the Bash command so the profile's shell runs it; Pi: leaves the command to the profile-aware bash tool; rtk rewrites only for POSIX profiles; is judged on the agent's own command: a blocked command stays blocked
- `packages/pi-agent-server/src/profile-shell.test.ts` (8 tests): runs a Command Prompt profile through the command variable; passes the command into WSL with WSLENV, keeping the user's WSLENV; stops the command on timeout and on abort, like Pi's own shell; fails clearly when the folder is gone; runs POSIX profiles in their own shell; runs POSIX profiles in the sandbox with the profile's shell; falls back to the sandbox's bash for non-POSIX profiles and says so; keeps the bash tool name and names the shell in its description
- `apps/electron/src/main/__tests__/git-bash.test.ts` (4 tests): recognizes bash.exe paths with different separators; rejects non-bash executable names; rejects missing bash.exe paths; accepts existing bash.exe files
