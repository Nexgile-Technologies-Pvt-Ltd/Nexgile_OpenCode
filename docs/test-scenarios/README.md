# Test scenarios for the closed gap-analysis issues (#1 to #93)

Audit of 10 Nov 2026. For every closed issue there is a list of scenarios with corner cases, the
expected result, and the test that checks it. The per-epic files below hold the details.

## How to run the tests

- Unit and integration tests: `bun run test` (about 8,300 tests).
- End-to-end tests drive the real app: `bun run electron:build`, then on Linux
  `xvfb-run -a -s "-screen 0 1440x900x24" bun run test:e2e` (146 tests, ~30 min).
  Linux also needs `bubblewrap socat xdotool x11-utils gnome-keyring libsecret-tools dbus-x11` and
  `bunx playwright install chromium` (CI installs them, see `.github/workflows/test.yml`).
- Type checks: `bun run typecheck:all`. Lint: `bun run lint` (0 errors). Translations: `bun run lint:i18n:sorted && bun run lint:i18n:parity`.

## What the results mean

- ✅ **Pass**: every scenario passes in the real app and the test suite (Linux).
- 🔧 **Fixed**: the audit found a gap or bug, fixed it, and added tests that now pass.
- ⏳ **Other thread**: a failure owned by the thread "Fix the 13 UI gap candidates".
- 🖐 **Manual**: part of the issue cannot be checked here (macOS, Windows, signing secrets, real
  external services). These are listed in each issue's scenarios.

Nothing was run on macOS or Windows. Every issue's acceptance criteria ask for macOS and Windows
e2e runs too; those still need a run on those machines (CI covers them once the GitHub Actions
runners start).

## Files

- [E0 Independence, release and privacy (#1 to #8)](E0-independence.md)
- [E1 Safety, permissions and trust (#9 to #17)](E1-safety.md)
- [E2 IDE shell and editor (#18 to #28)](E2-ide-shell.md)
- [E3 Terminal (#29 to #32)](E3-terminal.md)
- [E4 Checkpoints and review (#33 to #35)](E4-review.md)
- [E5 Specs and workflows (#36 to #44)](E5-specs.md)
- [E6 Steering and ignore files (#45 to #48)](E6-steering.md)
- [E7 Hooks (#49 to #54)](E7-hooks.md)
- [E8 Context providers, memory and models (#55 to #61)](E8-context-memory.md)
- [E9 Plugins, marketplaces, extensions and agents (#62 to #69)](E9-plugins-agents.md)
- [E10 Office outputs, browser and computer use (#70 to #76)](E10-outputs-browser.md)
- [E11 Background running and schedules (#77, #78)](E11-background.md)
- [E12 Enterprise (#79 to #82)](E12-enterprise.md)
- [E13 Keybindings, layout, notifications, logs, installers, feedback (#83 to #89)](E13-polish.md)
- [E14 Code health, tests, budgets and intent (#90 to #93)](E14-quality.md)
- [E15 Artifacts (#233, #234 to #300)](E15-artifacts.md)
- [The whole product with 14 large open-source systems](open-source/README.md): one end-to-end story for each,
  every feature in each story, with DeepSeek (`bun run oss:harness`)
- [Two made-up products with planted mistakes](depth/README.md), and the sheet that names each one: how deep the
  specifications of the agent are
- [Nexgile Studio, its Runtime and the Console](studio/README.md): scenarios as code, with an Excel sheet of what was seen
- [Specs, walk one: from an idea to a better product](specs/new-product.md): a story for somebody who has never seen the product, and its
  browser test
- [Specs, walk two: a system that others built](specs/existing-system.md): the same for a team that takes over code, a handbook and an old
  system.
- [The company map](company-map.md): six walks through all of it by hand, what to try beside them, and which test holds what
- [Release-readiness checklist (DSK-07, #471)](release-checklist.md): the manual pass each release
  candidate goes through on every system before its stable release

## Result per issue

| Issue | Title | Result | Notes |
|---|---|---|---|
| [#1](E0-independence.md) | [E0-1] Own auto-update feed and version manifest | 🔧 Fixed | Check Now while offline said "You're up to date", and a download that failed its checksum showed nothing. Now both show an error; new e2e covers both. |
| [#2](E0-independence.md) | [E0-2] Own OAuth relay or loopback-only OAuth | ✅ Pass (Linux) | Production Slack sign-in needs code.nexgile.com deployed and the redirect URL added (Sweety TODO). |
| [#3](E0-independence.md) | [E0-3] Point docs links and agent system prompt at Nexgile docs | ✅ Pass (Linux) |  |
| [#4](E0-independence.md) | [E0-4] Replace upstream sharing with local export (HTML, PDF, Markdown) | ✅ Pass (Linux) |  |
| [#5](E0-independence.md) | [E0-5] Code signing, notarization and a release CI pipeline | ✅ Pass (Linux) / 🖐 Manual | Pipeline tested; signing certificates and secrets are Sweety TODOs, so signed builds are not verifiable here. |
| [#6](E0-independence.md) | [E0-6] Separate namespaces from upstream with a migration | ✅ Pass + new test | New e2e: upgrade from ~/.craft-agent in the real app (setup, chats, saved key kept; old folder untouched; copied once). |
| [#7](E0-independence.md) | [E0-7] Remove out-of-scope surfaces from the desktop build | ✅ Pass (Linux) |  |
| [#8](E0-independence.md) | [E0-8] Own crash reporting with opt-in consent; privacy policy; rewrite README and NOTICE | ✅ Pass (Linux) / 🖐 Manual | Needs the Nexgile Sentry DSN build secret for real crash reports (Sweety TODO). |
| [#9](E1-safety.md) | [E1-1] Harden the renderer: sandbox, production CSP, remote evaluate default | ✅ Pass (Linux) |  |
| [#10](E1-safety.md) | [E1-2] Store credentials in the OS keychain with Electron safeStorage | ✅ Pass (Linux) | macOS Keychain and Windows DPAPI not testable here. |
| [#11](E1-safety.md) | [E1-3] Local isolated execution: per-session VM or sandbox with network egress policy | 🔧 Fixed | MCP servers started by Pages actions ignored "Also run MCP servers in the sandbox". Now they follow it. Sandbox default stays off (Sweety decision pending); macOS/Windows isolation is manual. |
| [#12](E1-safety.md) | [E1-4] "Always ask" for permanent deletion and protected paths in every mode | ✅ Pass (Linux) | Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates" |
| [#13](E1-safety.md) | [E1-5] Unified permission rules with Always allow / Needs approval / Blocked UI | ✅ Pass (Linux) |  |
| [#14](E1-safety.md) | [E1-6] Make Guarded (screened Auto) mode generally available and the default | ✅ Pass (Linux) |  |
| [#15](E1-safety.md) | [E1-7] Workspace trust, trusted folders, and confining writes to connected folders | 🔧 Fixed | Project hook files ran, and project steering files and AGENTS.md reached the model, in folders the user had not trusted. Now they load only after the folder is trusted; the Hooks and Steering panels mark them Untrusted. |
| [#16](E1-safety.md) | [E1-8] Site allow-lists and block-lists for the built-in browser | 🔧 Fixed | The site allow/block list was ignored when the agent browsed in the user's own Chrome (#75). Now enforced there too; new unit and e2e tests. |
| [#17](E1-safety.md) | [E1-9] Approved-variable list for ${VAR} expansion in MCP config | ✅ Pass (Linux) |  |
| [#18](E2-ide-shell.md) | [E2-1] Code editor with tabs, split view, folding and "add selection to chat" | ✅ Pass + new test | New e2e: unsaved edits vs. a change on disk (Keep my version / Reload), dirty tab asks before closing, binary files refused. |
| [#19](E2-ide-shell.md) | [E2-2] Explorer view with git status | ✅ Pass (Linux) |  |
| [#20](E2-ide-shell.md) | [E2-3] Search view: find and replace in files | ✅ Pass (Linux) |  |
| [#21](E2-ide-shell.md) | [E2-4] Source Control view with AI commit messages | ✅ Pass (Linux) |  |
| [#22](E2-ide-shell.md) | [E2-5] Run and Debug with the Debug Adapter Protocol (Node and Python first) | ✅ Pass (Linux) |  |
| [#23](E2-ide-shell.md) | [E2-6] Command palette, Quick Open and Go to line | ✅ Pass (Linux) | Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates" |
| [#24](E2-ide-shell.md) | [E2-7] Status bar with branch, problems, agent and sandbox state | ✅ Pass (Linux) |  |
| [#25](E2-ide-shell.md) | [E2-8] Markdown Review mode for .md files and specs, with edit in place | ✅ Pass (Linux) | Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates" |
| [#26](E2-ide-shell.md) | [E2-9] Import VS Code settings and keybindings | ✅ Pass (Linux) |  |
| [#27](E2-ide-shell.md) | [E2-10] Multi-root workspaces (more than one folder per session) | ✅ Pass (Linux) |  |
| [#28](E2-ide-shell.md) | [E2-11] LSP client with diagnostics, Problems panel and #problems | ✅ Pass (Linux) |  |
| [#29](E3-terminal.md) | [E3-1] Integrated PTY terminal per session with #terminal context | ✅ Pass + new test | New e2e: the shell exits with a code, Enter starts a new one in the same folder. |
| [#30](E3-terminal.md) | [E3-2] Agent dev servers in named terminals | ✅ Pass (Linux) |  |
| [#31](E3-terminal.md) | [E3-3] Terminal command timeout setting | ✅ Pass (Linux) |  |
| [#32](E3-terminal.md) | [E3-4] Windows terminal profiles: PowerShell, cmd, Git Bash, WSL | ✅ Pass (Linux) |  |
| [#33](E4-review.md) | [E4-1] Checkpoints per prompt with Restore, and Revert for the latest turn | 🔧 Fixed | Branching from an earlier answer gave the new chat the whole conversation (later turns too) on every non-Claude connection: no Pi turn anchor was ever saved. Fixed; new e2e checks the branch starts at that answer and files are untouched. |
| [#34](E4-review.md) | [E4-2] Per-file and per-hunk Accept / Reject with inline chat on a hunk | ✅ Pass (Linux) |  |
| [#35](E4-review.md) | [E4-3] Supervised mode: pause after each turn that edits files | ✅ Pass (Linux) |  |
| [#36](E5-specs.md) | [E5-1] Spec type, storage, Specs panel, "+" to start and Review button | ✅ Pass (Linux) |  |
| [#37](E5-specs.md) | [E5-2] Requirements-First and Design-First spec flows with approval gates | ✅ Pass (Linux) |  |
| [#38](E5-specs.md) | [E5-3] EARS requirement templates | ✅ Pass (Linux) |  |
| [#39](E5-specs.md) | [E5-4] Analyze Requirements | ✅ Pass (Linux) |  |
| [#40](E5-specs.md) | [E5-5] Bugfix specs | ✅ Pass (Linux) |  |
| [#41](E5-specs.md) | [E5-6] Quick Spec and Sync Files | ✅ Pass (Linux) |  |
| [#42](E5-specs.md) | [E5-7] Run spec tasks from tasks.md with live status and parallel waves | ✅ Pass (Linux) |  |
| [#43](E5-specs.md) | [E5-8] Workflows: control-flow nodes, Pause/Resume, recipes and /workflow-run | ✅ Pass (Linux) |  |
| [#44](E5-specs.md) | [E5-9] Optional property-based tests generated from requirements | ✅ Pass (Linux) |  |
| [#45](E6-steering.md) | [E6-1] Steering files with inclusion modes, nested AGENTS.md and self-updating folder instructions | ✅ Pass (Linux) |  |
| [#46](E6-steering.md) | [E6-2] Generate steering docs (product, tech, structure) | ✅ Pass (Linux) |  |
| [#47](E6-steering.md) | [E6-3] #[[file:]] and #[[folder:]] references inside steering | ✅ Pass (Linux) |  |
| [#48](E6-steering.md) | [E6-4] .nexgileignore, global ignore file and setting | ✅ Pass (Linux) |  |
| [#49](E7-hooks.md) | [E7-1] Hook file format and Hooks panel, compatible with automations.json | ✅ Pass (Linux) |  |
| [#50](E7-hooks.md) | [E7-2] Agent-event hooks that run actions and can block | ✅ Pass (Linux) |  |
| [#51](E7-hooks.md) | [E7-3] File Create / Save / Delete hook triggers with glob matchers | ✅ Pass (Linux) |  |
| [#52](E7-hooks.md) | [E7-4] Pre/Post spec-task hook triggers | ✅ Pass (Linux) |  |
| [#53](E7-hooks.md) | [E7-5] confirm options on Stop hooks | ✅ Pass (Linux) | Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates" |
| [#54](E7-hooks.md) | [E7-6] Starter hook gallery | ✅ Pass (Linux) |  |
| [#55](E8-context-memory.md) | [E8-1] Local codebase index for #codebase | ✅ Pass (Linux) |  |
| [#56](E8-context-memory.md) | [E8-2] #folder, #git diff, #url and #repository context providers | ✅ Pass (Linux) |  |
| [#57](E8-context-memory.md) | [E8-3] #docs library documentation lookup | ✅ Pass (Linux) |  |
| [#58](E8-context-memory.md) | [E8-6] / command menu for skills, agents, steering and built-ins | ✅ Pass (Linux) |  |
| [#59](E8-context-memory.md) | [E8-7] Memory view, memory modes, per-session switch and sensitive-topics setting | ✅ Pass (Linux) |  |
| [#60](E8-context-memory.md) | [E8-8] Project context URLs | ✅ Pass (Linux) |  |
| [#61](E8-context-memory.md) | [E8-9] Optional "Auto" model router | ✅ Pass (Linux) |  |
| [#62](E9-plugins-agents.md) | [E9-1] Plugin package format bundling skills, sources and agents | ✅ Pass (Linux) |  |
| [#63](E9-plugins-agents.md) | [E9-2] In-app catalog to discover and install plugins and MCP servers | ✅ Pass (Linux) |  |
| [#64](E9-plugins-agents.md) | [E9-3] Third-party plugin marketplaces from Git repositories | ✅ Pass (Linux) |  |
| [#65](E9-plugins-agents.md) | [E9-4] Two-way import and sync with Claude Code skills and plugins | ✅ Pass (Linux) |  |
| [#66](E9-plugins-agents.md) | [E9-5] Security scanning of plugins and skills on install | ✅ Pass (Linux) |  |
| [#67](E9-plugins-agents.md) | [E9-6] VS Code-compatible extension host (Open VSX) | ✅ Pass (Linux) |  |
| [#68](E9-plugins-agents.md) | [E9-7] Custom agents with an agent selector and /agent commands | ✅ Pass (Linux) |  |
| [#69](E9-plugins-agents.md) | [E9-8] Workspace and user mcp.json, and nexgilecode:// install links | 🔧 Fixed | Source config.json was written in place, so a reader could see half-written JSON (seen as a flaky e2e). Now written atomically. Cold-launch link on Windows: see the "Fix the 13 UI gap candidates" thread. |
| [#70](E10-outputs-browser.md) | [E10-1] Excel output with working formulas, formatting and charts | ✅ Pass (Linux) | Windows run lacked `uv` on PATH (environment). |
| [#71](E10-outputs-browser.md) | [E10-2] Office add-ins for Excel and PowerPoint linked to the desktop app | ✅ Pass (Linux) | Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates"; real Office on macOS/Windows is manual. |
| [#72](E10-outputs-browser.md) | [E10-3] Slide and design canvas outputs | ✅ Pass (Linux) |  |
| [#73](E10-outputs-browser.md) | [E10-5] Computer use: let the agent operate desktop apps | ⏳ Other thread | Fails on Linux too (typing into the target app). Owned by the thread "Fix the 13 UI gap candidates". xdotool now installed in CI. |
| [#74](E10-outputs-browser.md) | [E10-6] Import cookies into the built-in browser from Chrome, Edge or Firefox | ✅ Pass (Linux) | Windows run hit a locked Chrome profile (environment). |
| [#75](E10-outputs-browser.md) | [E10-7] Option to drive the user's own Chrome through an extension | 🔧 Fixed | See #16: the site policy now applies in the user's Chrome. |
| [#76](E10-outputs-browser.md) | [E10-8] Workflow recording in the browser | ✅ Pass (Linux) |  |
| [#77](E11-background.md) | [E11-1] Tray icon, launch at login, and scheduled tasks with the window closed | ✅ Pass (Linux) | Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates" |
| [#78](E11-background.md) | [E11-3] Project-scoped schedules | ✅ Pass (Linux) |  |
| [#79](E12-enterprise.md) | [E12-1] MDM / Group Policy managed settings | ✅ Pass (Linux) / 🖐 Manual | A real MDM profile / Group Policy is a Sweety TODO. |
| [#80](E12-enterprise.md) | [E12-2] OpenTelemetry export of agent activity | ✅ Pass (Linux) |  |
| [#81](E12-enterprise.md) | [E12-3] Audit export of sessions and tool calls | ✅ Pass (Linux) | Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates" |
| [#82](E12-enterprise.md) | [E12-5] Optional Nexgile account sign-in for licensing | ✅ Pass (fake service) / 🖐 Manual | No real Nexgile account service exists yet. |
| [#83](E13-polish.md) | [E13-1] User-customizable keybindings | ✅ Pass (Linux) |  |
| [#84](E13-polish.md) | [E13-2] Movable side bar and panels | ✅ Pass (Linux) | Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates" |
| [#85](E13-polish.md) | [E13-3] Notification types: needs input, success, failure | ✅ Pass (Linux) |  |
| [#86](E13-polish.md) | [E13-4] Export a chat to Markdown | ✅ Pass (Linux) | Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates" |
| [#87](E13-polish.md) | [E13-5] Output panel for MCP and hook logs, log export and update status | ✅ Pass (Linux) | Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates" |
| [#88](E13-polish.md) | [E13-6] Installers for every desktop platform and architecture | ✅ Pass (Linux) / 🖐 Manual | Installers on macOS/Windows and signing secrets are Sweety TODOs. |
| [#89](E13-polish.md) | [E13-7] In-app feedback button | ✅ Pass (Linux) |  |
| [#90](E14-quality.md) | [E14] Split SessionManager.ts and other large modules | ✅ Pass (Linux) |  |
| [#91](E14-quality.md) | [E14] Make the full test suite pass and add Electron end-to-end tests to CI | 🔧 Fixed | CI did not install bubblewrap, socat, xdotool, a keyring or Chromium, so several e2e tests could not run there; added. `bun run lint` failed with 13 errors on main; now 0 errors. GitHub Actions runners still never start (org setting, Sweety TODO). |
| [#92](E14-quality.md) | [E14] Accessibility and performance budgets | 🔧 Fixed | The keyboard-only chat flow flaked in the full run: Escape did not always close the search palette. Escape now closes it from the input. Axe and performance budgets pass. |
| [#93](E14-quality.md) | [KR-33] Smart intent detection (question vs action) | ✅ Pass (Linux) |  |

## Real model check

Key flows were also run against a real model (DeepSeek, `deepseek-chat`) in the built app: a chat
reply, and project steering that the model only sees after the folder is trusted (#15).
