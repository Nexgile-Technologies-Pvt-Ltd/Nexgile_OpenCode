# Platform restructure plan: desktop, cloud and collaborative specs

**Date:** 2026-11-27 · **Repository:** `Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode`, `main` at `67d9d1a9` (full history fetched) · **Type:** research and planning only. Nothing in the repository was changed.

**How to read this report.** Sections 3 and 4 describe what exists today, and every statement there cites a file path (with a line where it helps), a commit, or a page on 8090's site. Sections 5 to 11 are **proposals**. Where a proposal depends on something not in the repository (a database, a CRDT library, a hosting choice), it says so. Counts were measured with the commands in Appendix A.

---

## 1. Summary

The repository is much closer to a multi-product monorepo than its README suggests. The agent engine (`packages/shared`), the session host and RPC handlers (`packages/server-core`) and the wire protocol already run without Electron. The desktop app is a shell around them: its React UI talks to the app's own embedded WebSocket server on `127.0.0.1`. A web UI, a server Docker image and remote workspaces existed until 2026-11-09, when commit `b238e06a` removed them to make the app desktop-only. So most of the work is **adding** new apps beside the existing ones, **moving one thing** (the React app UI) out of `apps/electron`, and **building two new backends** (a control plane and a spec collaboration service).

Key recommendations:

1. **Keep every existing package path and name.** `main` merges upstream Craft Agents roughly every 9 days (`f206c9aa` on 2026-11-11, `3a2c895b` on 2026-11-20), and 175 commits under 9 author names landed since 2026-11-20. Mass moves would make both painful. New products go into new folders.
2. **Move the React app out of `apps/electron/src/renderer` into a new `packages/app-ui`**, so the desktop app and the cloud web app show the same screens. The removed web UI already did this through a Vite alias that pointed `@` at `../electron/src/renderer` (`b238e06a^:apps/webui/vite.config.ts`, lines 60 to 62).
3. **Run the cloud as one sandboxed runner per workspace**, each running the same headless `server-core` that the desktop app embeds. Do not rewrite it as a multi-tenant server: 203 non-test files in `packages/shared` and 89 in `packages/server-core` read and write the disk directly, and the config folder is a process-wide constant (`packages/shared/src/config/paths.ts:48`).
4. **Add a control plane** (`apps/platform-api`: accounts, organisations, GitHub App, task queue, runner lifecycle) and **a web client** (`apps/web`). Neither exists today, and there is no database in the repository.
5. **Build the spec product as a new collaborative service** whose source of truth is a database, and use the existing `.nexgile/specs/<name>/` Markdown files as the hand-off format to agents. The spec grammar can be reused as is: 32 of the 35 files in `packages/shared/src/specs` import no `fs`, `path` or `child_process`.
6. **Hand work items to agents three ways**: as a cloud task (the existing Threads feature, run in the workspace's runner), to the desktop app through an MCP server, and to other coding agents through the same MCP server. 8090 documents the MCP route for its own Work Orders.
7. **Extract only what a second product needs**: `packages/app-ui`, `packages/protocol`, `packages/agent-resources`, `packages/browser-host`, `packages/spec-model`. Agent core, providers, hooks, MCP and i18n are already outside Electron, so splitting `packages/shared` into more packages now would cost upstream merges and buy no new capability.
8. **Two files encode the opposite decision and must change first**: the README's "Product scope" section (`README.md:9-11`) and `scripts/__tests__/desktop-only-scope.test.ts`, which fails the test suite if `apps/webui`, `Dockerfile.server`, `scripts/build-server.ts` and similar paths exist.
9. **Desktop on Windows, Linux and macOS is already set up**: the release workflow builds six OS and architecture targets (`.github/workflows/release.yml:81-90`). But there are no published releases, and Actions runs on `main` today finish in about 2 seconds with "failure", which matches the spending-limit block recorded in earlier project notes (job logs not opened).

---

## 2. What the three products need

| # | Product | What the person asked for | What it needs from the code |
|---|---------|---------------------------|-----------------------------|
| 1 | **Desktop** | A standalone desktop app for Windows, Linux and macOS | What `apps/electron` already is, plus signed releases and CI that runs |
| 2 | **Cloud** | Connect a git repository and start and finish tasks as in the desktop app | The same agent engine running on a server, a browser client, repository access through a GitHub App, isolation per customer |
| 3 | **Specs** | Spec building and task creation in the style of 8090.ai, with several people collaborating | Multi-user documents (comments, suggestions, versions, roles), work items, and a hand-off of those work items to agents |

---

## 3. The repository today

### 3.1 Packages

Workspaces are `packages/*` and `apps/*` (`package.json:18-21`), so any new folder under either is picked up automatically.

| Path | Files | TS lines (incl. tests) | What it is, in its own words | Depends on |
|------|------:|------:|------------------------------|------------|
| `apps/electron` | 2,205 | 334,590 | "Electron desktop app for Nexgile Code" (`apps/electron/package.json`) | core, shared, server-core, ui |
| `apps/cli` | 9 | 3,798 | "Internal terminal client used only for server validation tests. Not shipped." | shared, server-core |
| `packages/shared` | 1,652 | 372,974 | "Shared business logic … agent, auth, config, credentials, MCP integration" (310 subpath exports) | core, session-tools-core |
| `packages/server-core` | 540 | 121,093 | "Reusable headless server infrastructure" (sessions, RPC handlers, transport, threads, tasks, artifacts) | core, shared, ui |
| `packages/ui` | 375 | 56,337 | "Shared React UI components … session viewer, chat display, markdown rendering" | core, shared |
| `packages/session-tools-core` | 93 | 17,344 | "Shared utilities for session-scoped tools (Claude and Pi)" | none of ours |
| `packages/pi-agent-server` | 85 | 10,702 | "Out-of-process Pi agent server communicating via JSONL over stdio" | Pi SDK |
| `packages/core` | 19 | 2,344 | Types (`artifact`, `message`, `session`, `workspace`) and small utils | none |
| `packages/session-mcp-server` | 3 | 498 | "MCP server that provides session-scoped tools … via stdio transport" | session-tools-core, shared |
| `packages/server` | 4 | 371 | "Internal headless server used only by the CLI validation tests. Not shipped." | core, shared, server-core |

Inside `apps/electron/src`: `renderer/` 1,092 files and 200,154 lines (the React app), `main/` 225 files and 48,357 lines (Electron main process), `shared/` 31 files and 7,592 lines (types, routes, settings registry), `transport/` 10 files and 1,659 lines, `preload/` 3 files. `apps/electron/resources/` holds 327 files.

### 3.2 How the desktop app runs today

```
apps/electron/src/renderer  (React, Vite)
   │  window.electronAPI = buildClientApi(client, CHANNEL_MAP)      transport/build-api.ts, transport/channel-map.ts (1,039 lines)
   ▼
WsRpcClient → ws://127.0.0.1:<port>                                 preload/bootstrap.ts:80
   ▼
WsRpcServer (one per app launch, random token, 127.0.0.1)           server-core/src/transport/server.ts:138; main/index.ts:699-708
   ├─ registerCoreRpcHandlers   (server-core/src/handlers/rpc/*)    shared with the headless server
   └─ registerGuiRpcHandlers    (apps/electron/src/main/handlers)   main/handlers/index.ts:20-33: system, workspace, browser,
   ▼                                                                browser cookies, Chrome, browser settings, workflows,
SessionManager                                                      settings, audit, terminal, debug, LSP
   server-core/src/sessions/SessionManager.ts
   ▼
Agent backends (shared/src/agent/backend/factory.ts):
   ClaudeAgent → Claude Agent SDK subprocess
   PiAgent     → packages/pi-agent-server subprocess (JSONL over stdio)
```

The important point is that the UI never calls the engine directly. It calls RPC channels over a WebSocket, so the same UI can call an engine that runs somewhere else.

### 3.3 What is already portable (evidence)

- **Platform seam.** `PlatformServices` (`packages/server-core/src/runtime/platform.ts:39`) is the injection point "SessionManager and core handlers receive … instead of importing directly from 'electron'" (same file, lines 1 to 7). A headless implementation exists (`runtime/platform-headless.ts:49`, sharp for images, console logging, GUI methods left undefined).
- **No Electron in the packages.** The only `electron` mentions under `packages/` are a comment in `server-core/src/runtime/platform.ts` and one dynamic import with a fallback to the `open` package in `packages/shared/src/utils/open-url.ts:16-29`.
- **The React app is browser-pure.** Its only Electron-flavoured imports are `@sentry/electron/renderer` (3 files) and `electron-log/renderer` (2 files). It imports nothing from `main/` or `preload/`, and Node built-ins appear only in a playground icon script (`renderer/playground/registry/generate-icons.ts`).
- **The protocol is browser-safe.** None of the 30 non-test files in `packages/shared/src/protocol` import `fs`, `os` or `child_process`.
- **The transport supports remote clients.** `WsRpcServerOptions` has `host`, `requireAuth` with `validateToken`, `validateSessionCookie` ("for web UI auth"), `tls`, `httpHandler` and `verifyUpgrade` for Origin checks (`server-core/src/transport/server.ts:87-127`). Only the default host is `127.0.0.1` (line 170).
- **Every RPC channel is already classified for local or remote use.** `packages/shared/src/protocol/routing.ts:1-9` describes an "exhaustive channel routing table for hybrid local/remote transport" with a test that fails until a new channel is classified. Measured: **861 channels in 96 groups, 328 `LOCAL_ONLY`, 533 `REMOTE_ELIGIBLE`**. Remote-eligible groups include `sessions` (33), `threads` (64), `artifacts` (42), `skills` (29), `projects` (27), `mcpConfig` (23), `tasks` (16), `sourceControl` (15), `llmConnections` (14), `hooks` (14), `modes` (14), `specs` (13), `automations` (12).
- **A headless server already runs the core handlers.** `packages/server/src/index.ts` calls `bootstrapServer` with `registerAllRpcHandlers: registerCoreRpcHandlers` (line 119), TLS from env, and a token; `apps/cli --validate-server` exercises it (`.github/workflows/validate-server.yml:34`). `bootstrap/headless-start.ts:502` also offers a health endpoint.
- **A Linux sandbox exists.** `packages/shared/src/sandbox/backends.ts:1-13`: bubblewrap on Linux (read-only host, private `/tmp`, own PID and network namespaces), Seatbelt on macOS, WSL2 plus bubblewrap on Windows, plus an egress proxy (`sandbox/egress-proxy.ts`).

### 3.4 What is bound to Electron

Measured from the `LOCAL_ONLY` groups in `routing.ts` and the folders in `apps/electron/src/main`.

| Capability | Where | Size | Notes |
|------------|-------|------|-------|
| Built-in browser panel | `apps/electron/src/main/browser-pane-manager.ts` + `browser-pane-manager/` | about 10,500 lines; `browserPane` 35, `browserSettings` 15, `browserWorkflow` 5, `browserCookies` 2 channels | Built on Electron `BrowserView` (`browser-pane-manager.ts:10, 274, 287`). It implements `IBrowserPaneManager` (`server-core/src/handlers/browser-pane-manager-interface.ts:165`, 349 lines). `NullBrowserPaneManager` (headless, no browser) and `RemoteBrowserPaneManager` (forwards calls to a desktop client) already implement the same interface. The command language (`browser_tool`) lives in `shared/src/agent/browser-tool-runtime.ts`, not in Electron. |
| Terminal | `apps/electron/src/main/terminal/` (node-pty) | 11 channels | node-pty runs fine on a Linux server; only its location is desktop-specific. |
| Language servers, debugger | `main/lsp/`, `main/debug/` (DAP and CDP clients) | 6 and 13 channels | Server-capable code in a desktop folder. |
| Extensions host, VS Code import, editor settings | `main/extensions.ts`, `src/extension-host/` | 22, 4, 4 channels | Marked desktop-only in their own headers (`main/handlers/extensions.ts:6`, `editor-settings.ts:5`). |
| Office add-in bridge | `server-core/src/office/`, channels `office` | 8 channels | Talks to local Office. |
| Window, menu, tray, theme, auto-update, notifications, badge, power, deep links | `main/*.ts` | `menu` 24, `theme` 18, `window` 14, `update` 11, `input` 13, `notification` 6 and others | Pure desktop shell. |
| OS secret store for credentials | registered by the desktop app; interface `OsSecretProtector` (`packages/shared/src/credentials/os-protection.ts:13`) | n/a | "Processes without Electron … keep the machine-bound file encryption" (same file, lines 1 to 11). |
| Artifact render check, visual export, thumbnails | `main/artifact-render-check.ts`, `artifact-export-host.ts`, `artifact-thumbnailer.ts`, installed with setters (`main/index.ts:99`) | n/a | Hidden `BrowserWindow`s. On a server these formats report "unavailable" unless another host is installed. |
| Agent-facing resources | `apps/electron/resources/` (docs, modes, permissions, skills, themes, artifact-kit, scripts, policy, workflow-recipes, config-defaults.json) | 327 files | The headless server reads them from the Electron folder: `server:dev` sets `NEXGILE_BUNDLED_ASSETS_ROOT=$PWD/apps/electron` (`package.json:28`). |

### 3.5 Single-user and local-disk assumptions (the real cloud blockers)

These matter more for the cloud than Electron does.

- **One config folder per process.** `CONFIG_DIR` is evaluated once when the module loads (`packages/shared/src/config/paths.ts:48`; default `~/.nexgile-opencode`, override `NEXGILE_CONFIG_DIR`). 57 non-test files in `shared` import it.
- **Direct disk access everywhere.** 203 non-test files in `packages/shared` and 89 in `packages/server-core` import `fs`; 51 across both use `child_process`.
- **Workspaces and projects are local folders.** `Workspace.rootPath` is an "absolute path to local workspace folder" (`packages/core/src/types/workspace.ts:30`). Specs, steering, hooks and agents live in the working folder's `.nexgile/` (`packages/shared/src/nexgile-project/paths.ts:1-24`).
- **GitHub through the `gh` login on the machine.** Repository listing uses `gh repo list` with "no token handling here" (`server-core/src/services/coding-repos/github.ts:1-4`). The PR watcher tries GitHub sources, then `gh auth token` (`server-core/src/services/pr-watch/token-chain.ts:1-7`). Threads call `gh pr …` (`server-core/src/threads/github.ts`).
- **Sign-ins that need a localhost callback.** ChatGPT OAuth "stays LOCAL_ONLY, requires localhost callback server" (`routing.ts:553-555`). The Nexgile account sign-in also redirects to a loopback address (`docs/nexgile-account.md`, "How it works").
- **No backend services in the repository.** `server-core/src/account/account-service.ts` is the client side of an OIDC sign-in used "for licensing only" (lines 1 to 11); the account server itself is not in this repository. The lockfile has no database client, ORM, queue or CRDT library (Appendix A).

### 3.6 History that matters

Commit `b238e06a` (2026-11-09, "Make Nexgile Code desktop-only: remove remote, server mode, messaging and web UI (#7)", 262 files, 32,448 lines deleted) removed:

- `apps/webui` (React entry, login page, shims for Electron-only modules, and `src/adapter/web-api.ts`, a "browser-compatible ElectronAPI implementation" that reused `WsRpcClient`, `buildClientApi` and `CHANNEL_MAP` and replaced native dialogs with a file input);
- `packages/server-core/src/webui` (`auth.ts`, `http-server.ts`, a web handler that served the UI and WebSocket on one port with cookie sessions);
- `Dockerfile.server` (based on `oven/bun:1.3-slim`), `scripts/build-server.ts`, `scripts/install-server.sh`, `scripts/docker-smoke-test.sh`;
- remote-server workspaces, the routed transport, thin-client and headless modes, and Settings > Server.

It added `scripts/__tests__/desktop-only-scope.test.ts`, which asserts those paths do not exist (line 19 onward), that `apps/cli` and `packages/server` stay private with no `bin`, and that there are no `messaging`, `remote` or server-mode channels. `.dockerignore` still mentions `Dockerfile.server` and `apps/docs-site` (lines 46 to 48).

This history is useful: Phase 1 can start from the removed code (`git show b238e06a^:<path>`) instead of from nothing, and those files came from upstream, which keeps the cloud web app close to what upstream ships.

### 3.7 Constraints on any restructure

- **Upstream merges.** `f206c9aa` (2026-11-11) and `3a2c895b` (2026-11-20, 79 files) merged Craft Agents releases. Git follows whole-file renames, but splitting a file across packages breaks those merges.
- **Very active `main`.** 175 commits since 2026-11-20; 1,039 commits in total.
- **Paths hard-coded in scripts.** `typecheck:all` lists each package directory (`package.json:26`); the renderer build cleans `apps/electron/dist/renderer` (`scripts/electron-build-renderer.ts:11-14`); Vite's root is `apps/electron/src/renderer` (`apps/electron/vite.config.ts:42`); the i18n coverage lint scans `apps/electron/src` (`scripts/check-i18n-coverage.ts:31`); `build:interceptor` points into `../../packages/shared/src` (`apps/electron/package.json`).
- **Hoisted install.** `bunfig.toml:16` uses `linker = "hoisted"` because Vite and esbuild expect it; a second React app has to live with the same React copy rules (`apps/electron/vite.config.ts:63-68`).
- **Tests are tied to the desktop build.** 321 Playwright e2e files under `apps/electron/e2e`; 1,295 unit test files across the repository.
- **CI.** The Validate and Tests runs on `main` at `67d9d1a9` (2026-11-27 12:38Z) completed in about 2 to 4 seconds with "failure"; the GitHub repository has no releases.

### 3.8 Spec, task and thread features that already exist (single user)

These are the starting point for product 3 and the execution side of product 2.

- **Specs**: `<projectRoot>/.nexgile/specs/<name>/` with `requirements.md` (feature) or `bugfix.md` (bugfix), `design.md` and `tasks.md` (`packages/shared/src/specs/types.ts:1-35`); approval gates per document (`approvePhase`, `reopenPhase` in `specs/flows.ts:142, 153`), high- and low-level design (`flows.ts:21`), EARS requirement statements and lint (`specs/ears.ts`), a spec grammar (`specs/grammar/`), property tests (`specs/property-tests.ts`).
- **Running a spec's tasks**: `server-core/src/specs/spec-task-runner.ts:1-15` turns `tasks.md` into a Conductor graph, runs independent tasks in parallel and ticks the boxes as they finish. **Sync Files** is "a read-only agent turn [that] ticks the tasks the code already implements" (`packages/shared/src/protocol/channels.ts:571-572`).
- **Steering**: project rules in `.nexgile/steering/*.md` with inclusion modes (`packages/shared/src/steering/types.ts:1-12`).
- **Tasks (Conductor)**: a `task.yaml` DAG of agent sessions with guards and routes (`packages/shared/src/tasks/schema.ts:1-20`).
- **Threads in projects**: a coordinator, threads in their own git worktrees, PRs found and watched with `gh`, resume after the app closes (`server-core/src/threads/`, `packages/shared/src/threads/lifecycle.ts:19`).
- **Project Library, memory, artifacts with versions and comments** (`shared/src/projects/library.ts`, `shared/src/artifacts/comments.ts`).

All of these are one person, one machine, files on disk.

---

## 4. What 8090 Software Factory does (from its own site and docs)

Read on 2026-11-27: `www.8090.ai` (home, `/software-factory`) and `docs.8090.ai` (introduction, quickstart, Requirements, Blueprints, Work Orders, Feedback, Knowledge Base, Skills, Automations, Codebase, Coding Agent Connection, MCP Servers). The Roles & Access Control page and the FAQ answers did not load, so roles, security, SSO and self-hosting are **unknown** from their pages. Only what the pages say is below.

**Positioning.** "The AI-native SDLC platform that refines intent, governs execution, verifies outputs and preserves the complete audit trail" (www.8090.ai). "An AI-native platform for orchestrating the software development lifecycle, where PMs, designers, engineers, and QA collaborate to ship high-quality software" (docs, Introduction). Core modules are Requirements, Blueprints, Work Orders and Feedback; agent features are Knowledge Base, Skills and Automations (docs, Introduction).

**The four stages** (www.8090.ai and `/software-factory`):

1. **Requirements**: "a collaborative, agent-assisted workspace to define, debate, and refine requirements." Two sections, Product Overview (six starter documents: Business Problem, Current State, Product Description, Personas, Success Metrics, Technical Requirements) and Feature Requirements (docs, Requirements).
2. **Blueprints**: "the technical design your engineers review and sign off on." Categories Containers, Components and Feature Blueprints; "Requirements say what, while the Feature Blueprint says how"; Mermaid diagrams and links to code files (docs, Blueprints).
3. **Work Orders**: "break the build into tasks and send them to your engineers and their agents through MCP, in Cursor, VS Code, or Claude Code." Fields: "ID, title, assignee, parent, phase, status, priority, type, and labels"; description with purpose, acceptance criteria and out-of-scope; dependencies ("Blocked by", "Blocking"); statuses Backlog, Blocked, Ready, In Progress, In Review, Completed, Canceled; linked PRs that link themselves when they mention the ID ("WO-123"); Table, Board and Roadmap views (docs, Work Orders).
4. **Feedback**: "collected and triaged to close the loop." Items (FB-N) grouped into Themes (THM-N), with a reporting API (docs, Feedback).

**Collaboration** (docs, Requirements and Blueprints): "Product, engineering, and business teams create and iterate together in real time" (Introduction); Editing, Suggesting and Viewing modes; changes "recorded as tracked suggestions that someone accepts or rejects", each showing its source ("a person, the agent, an automation, an MCP client, or the external API"); threaded comments with resolve and re-open; automatic version history across all documents of a project, with compare, named versions and restore; Markdown export. Roles named on the pages read: Owner, Editor, Viewer, and a "view-only organization role".

**Agents and connections.**
- Coding agents connect to an MCP server over HTTP with browser sign-in and a project header; the agent can list Work Orders assigned to the developer, read them, move them to In Progress and In Review, and link the PR (docs, Coding Agent Connection and Work Orders).
- Codebase: "Install the 8090 Software Factory GitHub App"; GitLab through a project access token; "The initial index usually takes 5 to 10 minutes"; a Drift Bot comments on PRs (docs, Codebase).
- Automations run "as its run-as user … with that person's permissions", with triggers (code push, document created or edited, schedule) and restrictions that "never give it more access than that person has" (docs, Automations).
- Skills live in the project and can be published to an organisation Skills Library (docs, Skills).
- "Agents keep running in the cloud when you close your machine" (`/software-factory`).
- Hosting: "We host it, maintain it, and keep it current" (www.8090.ai).

### 4.1 Where Nexgile already is, against those features

| 8090 feature (their words) | Nexgile today (single user) | Gap for product 3 |
|----------------------------|-----------------------------|-------------------|
| Requirements, product overview docs | `requirements.md` / `bugfix.md` per spec with EARS and approval gates (`shared/src/specs/`); steering docs (`shared/src/steering/`) | Multi-user editing, comments, suggestions, versions, product-level documents |
| Blueprints (technical design) | `design.md` per spec, high- or low-level (`specs/flows.ts:21`) | System-level design not tied to one feature; links to code |
| Work Orders with status, assignee, priority, dependencies, linked PRs | `tasks.md` checkbox lines run on the Conductor (`server-core/src/specs/spec-task-runner.ts`); Threads track PRs (`server-core/src/threads/pr-watcher.ts`) | Tasks as records (not lines), assignees, boards, roadmap |
| Feedback and Themes | Not found in the repository | New |
| Knowledge Base | Project Library and project memory (`shared/src/projects/library.ts`) | Organisation-wide, multi-user |
| Skills Library | Skills per workspace (`shared/src/skills/`), marketplaces (`shared/src/marketplaces/`) | Publish across an organisation |
| Automations with run-as user | Automations per workspace (`shared/src/automations/`, README "Automations") | Permissions of a person, restrictions |
| Coding agents via MCP | The app consumes MCP servers (`shared/src/mcp/`) and exposes session tools over stdio MCP (`packages/session-mcp-server`) | An HTTP MCP **server** for work items |
| GitHub App, code index | `gh` CLI login (`coding-repos/github.ts`), local index (`shared/src/codebase-index/`, "Node only … kept current by a file watcher") | GitHub App and hosted index |
| Durable cloud agents | Threads stop when the app closes and resume later (`shared/src/threads/lifecycle.ts:19`) | Product 2 |
| Drift checks | Spec Sync Files (`channels.ts:571-572`) | PR-level checks |

Nexgile should build its own product in this category, with its own design and words. The table only shows which building blocks it already owns.

---

## 5. Proposed target structure

### 5.1 Principles

1. **Add, don't move.** Existing paths stay; new products get new folders. The one exception is the React app (section 5.3), because two products must share it.
2. **One engine, three hosts.** The same `server-core` + `shared` engine runs inside the desktop app, inside each cloud runner, and is called by the spec service when an agent drafts or checks documents.
3. **One protocol.** Desktop, web and CLI clients speak the RPC channels in `packages/shared/src/protocol`; the cloud adds a gateway in front, not a second API for the same things.
4. **Platform differences behind interfaces that already exist**: `PlatformServices`, `IBrowserPaneManager`, `OsSecretProtector`, the `TokenChain` candidates.
5. **Deployables in `apps/`, libraries in `packages/`, deployment files in `infra/`.**

### 5.2 Target tree

```
Nexgile_OpenCode/
├── apps/
│   ├── electron/            # Product 1: desktop app. Path unchanged (rename to apps/desktop is optional, Phase 5)
│   ├── web/                 # Products 2 and 3: browser client. Agents area (cloud tasks) and Specs area
│   ├── cloud-runner/        # Product 2: agent host inside each workspace sandbox (grows from packages/server)
│   ├── platform-api/        # Products 2 and 3: control plane + specs service + MCP endpoint + runner gateway
│   └── cli/                 # unchanged, internal
├── packages/
│   ├── core/                # unchanged
│   ├── shared/              # unchanged path: agent engine, providers, hooks, MCP, skills, modes, specs, threads, i18n
│   ├── server-core/         # unchanged path: SessionManager, RPC handlers, transport, threads runner
│   ├── session-tools-core/  # unchanged
│   ├── session-mcp-server/  # unchanged
│   ├── pi-agent-server/     # unchanged
│   ├── ui/                  # unchanged: primitives, chat, markdown, artifact renderers
│   ├── server/              # unchanged: internal test server for --validate-server
│   ├── app-ui/              # NEW (Phase 2): the app's screens, from apps/electron/src/{renderer,shared,transport}
│   ├── protocol/            # NEW (Phase 2): wire contract, from packages/shared/src/protocol; shared re-exports it
│   ├── agent-resources/     # NEW (Phase 2): agent-facing files, from apps/electron/resources (docs, modes, skills, …)
│   ├── browser-host/        # NEW (Phase 3): IBrowserPaneManager on headless Chromium, for runners
│   ├── platform-client/     # NEW (Phase 3): typed client of platform-api, for web and desktop
│   ├── db/                  # NEW (Phase 3): schema and migrations of the control plane and specs
│   └── spec-model/          # NEW (Phase 4): pure spec types and grammar, from packages/shared/src/specs
├── infra/                   # NEW: Dockerfile.runner, Dockerfile.api, local compose, deployment manifests
├── scripts/  docs/  .github/  # existing; one workflow per product
```

### 5.3 Where each product lives

| Product | Folders | Shared with the others |
|---------|---------|------------------------|
| 1. Desktop | `apps/electron` (shell: window, menu, tray, updates, browser panel, terminal, LSP, extensions) | `packages/app-ui`, the engine packages, `agent-resources` |
| 2. Cloud | `apps/web` (Agents area), `apps/platform-api` (accounts, repos, tasks, gateway), `apps/cloud-runner`, `packages/browser-host`, `infra/` | `packages/app-ui` (same screens), the engine packages, `agent-resources`, `platform-client`, `db` |
| 3. Specs | `apps/web` (Specs area), `apps/platform-api` (specs module and MCP endpoint), `packages/spec-model` | sign-in, organisations, members and repositories from the cloud control plane; Threads from the runner to execute work items |

**Why one web app and one API for products 2 and 3 (recommended, decision D3).** Both need the same sign-in, organisations, members, connected repositories and GitHub App, and the main link between them is "this work item becomes a cloud task". Two areas of one app and two modules of one service keep that link in-process. They can be split later along those module lines if separate teams own them.

### 5.4 What each new folder is for

- **`packages/app-ui`**: everything the React app needs that is not Electron: `apps/electron/src/renderer` (screens, atoms, hooks), `apps/electron/src/shared` (types, routes, settings registry), and the client half of `apps/electron/src/transport` (`build-api.ts`, `channel-map.ts`). It exports the `App` and a way to inject the client (`window.electronAPI` keeps its name at first; 290 renderer files use it 1,387 times, so renaming it is a separate, later change). The `@` and `@config` aliases (`apps/electron/vite.config.ts:61-62`) move with it.
- **`apps/web`**: the browser host for `app-ui`, as `apps/webui` was: a Vite entry, a web adapter for the Electron-only methods (file pickers, open URL, notifications, theme), sign-in pages, and the new Specs area.
- **`apps/cloud-runner`**: a small entry like `packages/server/src/index.ts` (185 lines) that boots `server-core` with the headless platform, accepts only tokens issued by `platform-api`, installs `browser-host`, a cloud secret protector and a GitHub App token candidate, and reports health (`startHealthHttpServer`, `bootstrap/headless-start.ts:502`).
- **`apps/platform-api`**: identity (or a front for the existing Nexgile account server, decision D4), organisations and members, GitHub App installation and short-lived tokens, workspace and runner lifecycle, a WebSocket gateway to runners, the specs module (documents, comments, suggestions, versions, work items, approvals, audit), and an HTTP MCP endpoint for coding agents.
- **`packages/protocol`**: `packages/shared/src/protocol` moved whole (it is already browser-safe), with `@nexgile/shared/protocol` re-exporting it so no import changes. The web app and `platform-api` then need the contract without pulling the Node-heavy `shared`.
- **`packages/agent-resources`**: the agent-facing part of `apps/electron/resources` (docs, modes, permissions, skills, themes, artifact-kit, scripts, policy, workflow-recipes, `config-defaults.json`, tool-icons). Icons, DMG backgrounds, tray images, `Assets.car`, the Chrome extension and the Office add-in stay in `apps/electron`. The runner image and the desktop package both copy from the new place.
- **`packages/browser-host`**: an `IBrowserPaneManager` implementation on headless Chromium. Playwright is already a dependency (`@playwright/test` 1.63.0 in `package.json`) and journeys already use it (`packages/shared/src/journeys/run.ts`). Screenshots or a screencast reach the web app through the existing `browserPane` push channels.
- **`packages/spec-model`**: the 32 pure files of `packages/shared/src/specs` (types, EARS, flows, grammar, `tasks-md.ts`), re-exported from `@nexgile/shared/specs`. `storage.ts` and the other two disk-bound files stay in `shared`.
- **`packages/db`, `packages/platform-client`, `infra/`**: new; nothing like them exists today.

---

## 6. Shared packages: what to extract and what to leave

The coordinator's brief asked specifically about agent core, providers, hooks, MCP, browser tooling and i18n.

| Area | Where today | Electron-free? | Disk or process bound? | Needed by | Recommendation |
|------|-------------|----------------|------------------------|-----------|----------------|
| Agent core | `packages/shared/src/agent/` (145 files, 53,279 lines) + `server-core/src/sessions/` | Yes | 2 of 24 files in `agent/backend` touch `fs`/`child_process`; backends spawn subprocesses | Desktop, runner | **Leave.** The runner runs it unchanged in a container. |
| Providers | `shared/src/config/provider-catalog.ts`, `models-pi.ts` (pure), `server-core/src/model-fetchers/`, `packages/pi-agent-server` | Yes | Catalog pure; credentials in `shared/src/credentials` | Desktop, runner; catalog also for web forms | **Leave.** The renderer already imports the catalog straight from source through the `@config` alias (`apps/electron/vite.config.ts:62`; 5 renderer files import `@config/provider-catalog`), so `packages/app-ui` must keep that alias. |
| Hooks | `shared/src/hooks/` (31 files), `agent-hooks/` | Yes | 15 of 31 touch `fs`/`child_process` (command hooks run shell commands) | Desktop, runner | **Leave.** In the cloud they run inside the sandbox. |
| MCP | `shared/src/mcp/` (0 of 8 touch disk), `mcp-config/` (9 of 12), `packages/session-mcp-server` | Yes | stdio servers are local processes | Desktop, runner | **Leave.** stdio servers run inside the runner. The specs MCP **server** is new code in `platform-api`. |
| Browser tooling | Commands: `shared/src/agent/browser-tool-runtime.ts`, `browser-tools.ts`. Host: Electron `browser-pane-manager*` | Commands yes, host no | Host needs a real browser | Desktop, runner | **Extract a second host**: `packages/browser-host`. Leave the commands where they are. |
| i18n | `shared/src/i18n/` + `locales/en.json` (593 KB, 8,496 flat keys) | Yes (used by main and renderer) | No | All clients | **Leave** for now; add new products' keys with their own prefixes (`web.*`, `specs.*`) so parity, sorted and coverage lints keep working. Extract to `packages/i18n` only if `apps/web` cannot tree-shake it. |
| Protocol | `shared/src/protocol/` (30 files, browser-safe) | Yes | No | All clients, gateway | **Extract** to `packages/protocol` with a re-export. |
| App UI | `apps/electron/src/renderer` + `src/shared` + client transport | Yes (apart from Sentry and log shims) | No | Desktop, web | **Extract** to `packages/app-ui`. |
| Agent resources | `apps/electron/resources` | n/a | Files | Desktop, runner | **Extract** to `packages/agent-resources`. |
| Spec model | `shared/src/specs` (32 of 35 files pure) | Yes | 3 files use disk | Desktop, runner, specs service, web editor | **Extract** the pure part to `packages/spec-model`. |
| Terminal, LSP, debug | `apps/electron/src/main/{terminal,lsp,debug}` | No (they live in main) | node-pty, child processes | Desktop; runner later | **Move to `server-core` later** (Phase 3 for terminal), behind the same channels, so the runner can offer them. |
| Credentials | `shared/src/credentials/` with `OsSecretProtector` | Yes | Encrypted file | Desktop, runner | **Leave**; add a cloud protector in the runner (key from the control plane's key service). |

---

## 7. How each product is built on this structure

### 7.1 Product 1: desktop (Windows, Linux, macOS)

Little changes. The packaging is already there: `apps/electron/electron-builder.yml` builds DMG and ZIP for macOS (lines 137 to 139), NSIS for Windows (210 to 211), and AppImage, deb, rpm and pacman for Linux (287 to 291); `release.yml` runs macOS arm64 and x64, Windows x64 and arm64, Linux x64 and arm64 (lines 81 to 90) with macOS signing secrets (lines 126 to 129). The sandbox has a backend per OS (section 3.3).

What is missing is operational: Actions runs end in seconds (section 3.7), so no installer has been built in CI and there are no releases; earlier project notes also list Windows and macOS e2e as untested. After Phase 2 the desktop app imports its screens from `packages/app-ui` instead of `src/renderer`; its own folder keeps the Electron shell. An optional later step (Phase 5) is "Open a cloud workspace" from the desktop app, which upstream supported before `b238e06a` removed the routed transport; `routing.ts` and `RemoteBrowserPaneManager` still exist for that.

### 7.2 Product 2: cloud

```
Browser: apps/web (packages/app-ui screens + cloud pages)
   │ HTTPS: sign-in, orgs, repositories, tasks          │ WSS: the same RPC channels as desktop
   ▼                                                    ▼
apps/platform-api ── gateway checks the person and the workspace, then forwards the WebSocket
   │ starts, stops and wakes runners; mints GitHub App installation tokens
   ▼
One runner per workspace (container or microVM), apps/cloud-runner
   ├─ server-core: SessionManager, RPC handlers, Threads runner, Conductor
   ├─ Claude Agent SDK CLI and pi-agent-server subprocesses, as on desktop
   ├─ git checkouts and thread worktrees; gh uses GH_TOKEN from the installation token
   ├─ packages/browser-host (headless Chromium) for the browser tool
   └─ persistent volume: NEXGILE_CONFIG_DIR + /workspace
```

**Why one runner per workspace.** The engine keeps its state in process and under one config folder (section 3.5). Giving each workspace its own process and volume runs that code unchanged. A shared multi-tenant server would mean replacing the storage under 290+ files first. A runner can be stopped when idle and started again: Threads already resume after a stop (`shared/src/threads/lifecycle.ts:19`, stop reasons `app_closed`, `paused`, `archived`).

**Repository access.** The person installs a Nexgile GitHub App on their repositories. `platform-api` mints short-lived installation tokens; the runner sets them as `GH_TOKEN` for `gh` and git, and as a new candidate in `TokenChain` (`services/pr-watch/token-chain.ts`). The existing worktree, PR and PR-watch code then works as on desktop.

**Isolation.** The tenant boundary is the container or microVM, not the bubblewrap sandbox; bubblewrap and the egress proxy stay useful inside it. Untrusted repository content is already handled by the folder-trust rules for `.nexgile/` (`nexgile-project/paths.ts:21-24`); a cloud workspace needs an explicit "trust this repository" step.

**What the web client gets of the 328 desktop-only channels** (proposal):

| Group(s) | In the cloud |
|----------|--------------|
| `theme`, `keybindings`, `dialog`, `shell`, `notification`, `appearance` | Done by `apps/web` in the browser (the old `web-api.ts` did dialogs and theme this way) |
| `browserPane`, `browserSettings`, `browserWorkflow`, `browserCookies` | Served by the runner through `packages/browser-host` (Phase 3) |
| `terminal` | Served by the runner once the terminal manager moves to `server-core` (Phase 3) |
| `lsp`, `debug` | Later |
| `window`, `menu`, `update`, `badge`, `power`, `background`, `deeplink`, `gitbash`, `extensions`, `office`, `vscodeImport`, `editorSettings`, `chromeBrowser` | Not offered |
| `account`, `telemetry` | Handled by `platform-api` |

**Provider sign-ins.** API keys work as on desktop. Sign-ins with a localhost callback (ChatGPT, section 3.5) need a hosted redirect; each provider's terms for using a personal subscription from a hosted service should be checked before offering them.

### 7.3 Product 3: collaborative specs

**Source of truth.** Collaboration needs per-person edits, suggestions, comments and history, which Markdown files in a repository cannot hold. So the specs service stores documents in its database, and **"Export to repository" writes the existing format** (`.nexgile/specs/<name>/requirements.md`, `design.md`, `tasks.md`, plus steering files) on a branch and opens a PR. That keeps the desktop app, the cloud runner and the Conductor working on specs exactly as they do now (`server-core/src/specs/spec-task-runner.ts`). Import goes the other way through `packages/spec-model`.

**Data model (proposal):**

```
Organization ── Members (owner, admin, editor, viewer)
 └─ Project ── Connected repositories (GitHub App)
     ├─ Product documents (overview and steering)
     ├─ Spec (feature | bugfix) ↔ .nexgile/specs/<name>/
     │    ├─ Documents: requirements | bugfix, design, tasks  (live document + saved versions)
     │    ├─ Phase approvals (reuse SpecWorkflowState and approvePhase from specs/flows.ts)
     │    └─ Work items (from tasks.md lines → records: status, assignee, priority, depends on, linked PR, thread)
     ├─ Comments (threaded, anchored to a range) · Suggestions (accept or reject, with author or agent as source)
     ├─ Knowledge files · Skills shared across the project
     └─ Activity and audit log
```

**Real-time editing.** The app already depends on TipTap 3 (`package.json` dependencies). Shared editing needs a CRDT or OT layer, which is **not** in the repository today (none in `bun.lock`); choosing one is decision D5.

**Agent help while writing.** The specs service calls the engine for drafting, EARS checks and design generation. The prompts already exist (`specs/spec-agent-prompt.ts`), so the first version can run these turns in the project's cloud runner instead of adding a second agent stack.

**From work item to code**, three routes over one set of records:
1. **Cloud task**: "Run in cloud" starts a thread in the project's runner (the `threads` channels are all remote-eligible). The thread's PR links back to the work item.
2. **Desktop**: the desktop app adds the specs MCP endpoint as an HTTP MCP source (MCP over HTTP is supported, README "Features"), lists assigned work items and runs them as threads or spec tasks locally.
3. **Other coding agents** use the same MCP endpoint, as 8090 documents for its Work Orders.

---

## 8. Migration in phases

Sizes are rough and relative (S, M, L, XL), not estimates in days.

### Phase 0: decide (S)

- Answer the decisions in section 11, above all D1 (upstream merges).
- Replace the README "Product scope" section and rewrite `scripts/__tests__/desktop-only-scope.test.ts` into a test of the new scope (for example: the desktop package still does not depend on `apps/web`, `platform-api` or the runner, and `packages/server` and `apps/cli` stay private).
- Fix CI billing so the workflows run; otherwise nothing below can be checked on Windows or macOS.

**Done when** the new scope is written down and CI runs.

### Phase 1: a web client on a runner, nothing moved (M)

- Restore `apps/webui` from `b238e06a^` as `apps/web`, and `packages/server-core/src/webui` (cookie auth, one-port HTTP and WebSocket) for local development.
- Create `apps/cloud-runner` from `packages/server/src/index.ts`, and `infra/Dockerfile.runner` from the removed `Dockerfile.server` (Bun base image, git, ripgrep).
- Keep the Vite alias into `apps/electron/src/renderer` for now, exactly as the old web UI did.

**Done when** a browser connects to a runner in a local container, opens a workspace on a cloned repository, and runs a session and a thread end to end. Desktop e2e unchanged.

### Phase 2: shared screens and contracts (M to L)

- `git mv apps/electron/src/renderer → packages/app-ui/src` (plus `src/shared` and the client transport), in one PR with no other changes, right after an upstream merge. Update `apps/electron/vite.config.ts:42`, `scripts/electron-build-renderer.ts`, `scripts/check-i18n-coverage.ts:31`, `typecheck:all`, and the e2e paths.
- Move `packages/shared/src/protocol` to `packages/protocol`, keeping `@nexgile/shared/protocol` as a re-export.
- Move the agent-facing part of `apps/electron/resources` to `packages/agent-resources`; point `electron-builder.yml`, `copy-assets.ts` and `NEXGILE_BUNDLED_ASSETS_ROOT` at it.

**Done when** `bun run validate:dev`, the i18n lints and the desktop e2e pass, and `apps/web` builds with no alias into `apps/electron`.

### Phase 3: cloud platform (L to XL)

- `apps/platform-api` and `packages/db`: sign-in, organisations, members, workspaces, runner lifecycle, WebSocket gateway, GitHub App with installation tokens.
- Runner: cloud secret protector, GitHub App token candidate, idle stop and wake, persistent volumes, egress policy.
- `packages/browser-host` on headless Chromium; move the terminal manager into `server-core`.
- Web: connect repository, task list, task detail (reusing the Threads screens).

**Done when** a person signs in on the web, connects a GitHub repository, starts a task, closes the tab, comes back to a finished thread, and the PR is open on GitHub.

### Phase 4: collaborative specs (L to XL)

- `packages/spec-model` (pure spec files, re-exported from `shared`).
- Specs module in `platform-api`: documents, live editing, suggestions, comments, versions, phase approvals, work items, audit; export to and import from `.nexgile/specs`.
- Specs area in `apps/web`; HTTP MCP endpoint for work items; "Run in cloud" from a work item.

**Done when** two people edit the same requirements document at once, one approves the phase, work items are generated, one runs as a cloud task whose PR links back, and the desktop app lists the same work items over MCP.

### Phase 5: optional clean-ups (M, only after D1)

- Rename `apps/electron` to `apps/desktop`.
- Bring back "Open a cloud workspace" in the desktop app through the routed transport.
- Split `packages/shared` further only where a product needs it and upstream no longer merges.

---

## 9. Risks

| Risk | Why it matters | Mitigation |
|------|----------------|------------|
| Upstream merges break | Splitting files across packages defeats git's rename detection; merges every ~9 days | Phase 2 moves whole folders only, in one PR after an upstream merge, with re-export shims; keep a rename map in `docs/` (now [`docs/upstream-merges.md`](upstream-merges.md): the merge procedure, the rename map and `bun run upstream:check`) |
| Conflicts with in-flight work | 175 commits in a week, several authors and many Claude threads pushing to `main` | Announce a short freeze for the Phase 2 move; do it as a pure `git mv` PR; rebase open branches right after |
| Multi-tenant code execution | Agents run arbitrary commands and MCP servers | One container or microVM per workspace; no shared host processes; egress policy; secrets injected per workspace and never written to the image |
| Prompt injection from repositories | `.nexgile/` content "can come from anyone who wrote to the repository" (`nexgile-project/paths.ts:21-24`) | Keep the folder-trust gate; add an explicit trust step when a repository is connected |
| Features missing in the web app | 328 channels are desktop-only today | Publish the table in section 7.2 as the cloud feature list; build the browser host and terminal in Phase 3 |
| The scope test blocks Phase 1 | `desktop-only-scope.test.ts` fails CI when the removed paths come back | Rewrite it in Phase 0 |
| Cost of idle runners | One runner per workspace | Stop when idle; Threads resume after a stop |
| Provider sign-ins in the cloud | Localhost callbacks; possible terms limits on personal subscriptions | API keys first; hosted redirects only where the provider allows it |
| Two React apps with one hoisted install | Duplicate React copies broke builds before (`vite.config.ts:63-68`) | Same `dedupe` and alias settings in `apps/web`; keep React versions aligned |
| Licence and branding | The app is based on Craft Agents under Apache-2.0 (`NOTICE`, `TRADEMARK.md`) | Keep `NOTICE` in every distributed image and site; keep the Craft name out of product naming |

---

## 10. What stays unchanged

- Package names and paths: `@nexgile/core`, `shared`, `server-core`, `ui`, `session-tools-core`, `session-mcp-server`, `pi-agent-server`, `server`, and `apps/electron`, `apps/cli`.
- The RPC protocol, channel names and the routing table (`packages/shared/src/protocol`), only relocated behind a re-export in Phase 2.
- The agent engine and its behaviour: backends, modes, permissions, hooks, MCP, skills, providers, Threads, Conductor.
- The config folder layout `~/.nexgile-opencode` and `NEXGILE_CONFIG_DIR` (each runner gets its own).
- The project `.nexgile/` format (specs, steering, hooks, agents), which becomes the exchange format between the spec product and agents.
- The locale file `packages/shared/src/i18n/locales/en.json` and its parity, sorted and coverage lints.
- The desktop build, signing and release scripts until the optional Phase 5 rename.
- The per-issue workflow and tests (`bun test`, `validate:dev`, e2e).

---

## 11. Decisions needed from Aryan

These decisions, with D7 to D12 added during planning, are recorded as Architecture Decision Records in `docs/adr/` (FND-01); the ADRs hold their current status and answers.

| # | Decision | Recommendation |
|---|----------|----------------|
| D1 | Keep merging upstream Craft Agents releases? | Yes for now, which is why the plan adds instead of moving. Revisit before Phase 5. |
| D2 | Cloud hosting: own Kubernetes cluster, or a managed sandbox service for runners? | Pick whatever gives one isolated container or microVM per workspace with a persistent volume; the code does not depend on the choice. |
| D3 | One web app and one API for Cloud and Specs, or separate ones? | One of each, with two areas and two modules (section 5.3). |
| D4 | Identity: extend the existing Nexgile account server (OIDC, licensing) or build sign-in into `platform-api`? | Reuse the account server if it supports organisations and members; it is outside this repository, so this needs checking. |
| D5 | Real-time editing library for specs (a CRDT such as Yjs, or another) | Choose in Phase 4; it must work with TipTap 3, which the app already uses. |
| D6 | Product names for the cloud and spec products | Needed before Phase 3 for the i18n key prefixes and the web routes. |

---

## Appendix A: how the numbers were measured

All on `main` at `67d9d1a9` after `git fetch --unshallow`.

- Files and lines per package: `git ls-files <dir> | wc -l` and the line count of its `.ts`/`.tsx` files (tests included).
- Channels: a Bun script importing `LOCAL_ONLY_CHANNELS`, `REMOTE_ELIGIBLE_CHANNELS` and `RPC_CHANNELS` from `packages/shared/src/protocol/` printed 328, 533, 861 and 96 groups, plus the per-group counts used above.
- Disk access: non-test `.ts` files importing `fs`, `node:fs`, `fs/promises` or `node:fs/promises` (shared 203, server-core 89); `child_process` 51 across both; `CONFIG_DIR` 57 files in shared.
- Electron imports: `grep` for `from 'electron'`, `require('electron')` and `import('electron')` under `packages/`.
- Renderer imports: `grep` for `electron`, `@sentry/electron` and `electron-log` imports and for `../main`/`../preload` paths under `apps/electron/src/renderer`.
- Spec purity: files in `packages/shared/src/specs` without `fs`, `path` or `child_process` imports (32 of 35).
- Browser host size: `cat browser-pane-manager.ts browser-pane-manager/*.ts | wc -l` (10,488).
- Lockfile: no `yjs`, `y-prosemirror`, `@tiptap/extension-collaboration`, `pg`, `postgres`, `drizzle` or Prisma client entries in `bun.lock` (only `@prisma/instrumentation`, pulled in by Sentry).
- History: `git show --stat b238e06a`, `git log --merges --grep upstream`, `git log --since=2026-11-20 | wc -l`.
- CI and releases: GitHub Actions run list and job list for run 46000266593; release list (empty).

## Appendix B: 8090 pages read

`https://www.8090.ai/`, `https://www.8090.ai/software-factory`, `https://www.8090.ai/blog/series-a`, `https://www.8090.ai/customer-stories/cms-claimscore`, `https://docs.8090.ai/general/introduction`, `/general/quickstart`, `/modules/requirements`, `/modules/blueprints`, `/modules/work-orders`, `/modules/feedback`, `/modules/knowledge-base`, `/modules/skills`, `/modules/automations`, `/codebase/overview`, `/connections/connect-coding-agent`, `/connections/mcp-servers`. Not loaded: Roles & Access Control, and the FAQ answers on the home and Software Factory pages.
