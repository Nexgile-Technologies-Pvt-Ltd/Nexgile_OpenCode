# E1. Safety, permissions and trust

Test scenarios for issues #9 to #17. See [README.md](README.md) for how to run them and what each result means.

## #9 [E1-1] Harden the renderer: sandbox, production CSP, remote evaluate default

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- The main window is created with `sandbox: true` (today `sandbox: false` at `apps/electron/src/main/window-manager.ts:263`) and every renderer feature still works.
- The production CSP in `packages/app-ui/src/renderer/index.html` has no `'unsafe-eval'` and no `http://localhost:8097` DevTools origin. Development builds may keep them.
- The `allowRemoteEvaluate: true` default (`packages/shared/src/config/storage.ts:138`, "Allow remote agents to call `browser_tool evaluate` on local browser") is reviewed, and the decision is recorded in the pull request.
- Verified in the desktop app on macOS, Windows and Linux.
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 9.1 | Main window sandboxed under the production CSP; features still work | sandbox on, no unsafe-eval, chat works | e2e renderer-hardening |
| 9.2 | Corner: a link opened from chat | Goes through the main-process bridge and URL check; javascript:/file: refused | e2e renderer-hardening › opening a link… + unit url-safety |
| 9.3 | Corner: leftover "remote agents run JavaScript" setting | Removed; startup clears allowRemoteEvaluate | Dev 1 regression fix 0dee253 |

**End-to-end tests (real app)**

- the main window is sandboxed and runs under the production CSP, and the app still works (`e2e/renderer-hardening.e2e.ts`)
- opening a link goes through the main-process bridge and its URL check (`e2e/renderer-hardening.e2e.ts`)

**Unit and integration tests**

- `apps/electron/vite/__tests__/production-csp.test.ts` (3 tests): drops unsafe-eval and the React DevTools origin, keeps everything else; ${page}: production build has no unsafe-eval, no DevTools origin and no DevTools loader; leaves the development CSP of index.html untouched (Vite HMR needs eval)
- `apps/electron/src/main/__tests__/preload-sandbox.test.ts` (2 tests): ${entry} needs nothing a sandboxed preload cannot load; the main window and the browser toolbar are created sandboxed
- `apps/electron/src/main/__tests__/preload-bridge.isolated.ts` (5 tests): opens safe URLs and refuses dangerous ones; rejects callers that are not app windows; opens paths and shows items in folders; runs the OAuth callback server in main and hands the redirect to the window that started it; closes the callback server when its window goes away
- `packages/server-core/src/handlers/rpc/system.open-url.test.ts` (9 tests): routes nexgilecode action links internally via deeplink:navigate; routes workspace deep links to workspace target when URL workspace differs; falls back to client openExternal for nexgilecode window-mode links; keeps forwarding normal http URLs via client openExternal; rejects unsupported protocols with a per-scheme reason; rejects javascript: URLs with the JavaScript-specific reason; rejects malformed URLs through the shared classifier instead of raw URL parsing; opens Nexgile docs links in-app as the bundled page, with the anchor; opens docs pages that are not bundled in the browser
- `packages/shared/src/utils/__tests__/url-safety.test.ts` (21 tests): classifies http:// as safe-external; classifies https:// as safe-external; classifies mailto: as safe-external; classifies tel: as safe-external; classifies sms: as safe-external; classifies nexgilecode:// as internal-deeplink; is case-insensitive for the scheme; attaches a file-specific reason that mentions preview blocks for file: URLs; attaches a JS-specific reason for javascript: URLs; rejects empty string with a scheme-less reason; rejects whitespace-only string; rejects plain text that is not a URL with a malformed reason; trims leading/trailing whitespace before classifying; formats a scheme-bearing dangerous classification with parenthesized scheme; omits the parenthesized scheme when no scheme is present; returns an empty string for non-dangerous classifications; returns true for http/https; returns true for custom app schemes; returns false for internal deep links; returns false for dangerous schemes; returns false for malformed input

## #10 [E1-2] Store credentials in the OS keychain with Electron safeStorage

**Audit result:** ✅ Pass (Linux). macOS Keychain and Windows DPAPI not testable here.

**Acceptance criteria**

- Credentials are encrypted with Electron `safeStorage`, backed by the OS keychain, instead of a key derived from the machine ID.
- Credentials stored by the current backend are migrated on first launch, with no re-entry needed.
- The behaviour when the OS secret store is unavailable is defined and tested.
- Verified in the desktop app on macOS, Windows and Linux.
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 10.1 | Upgrade with credentials in the old encrypted file | Moved to the OS keychain on first launch; chat keeps working without re-entry | e2e credentials-keychain › migrates saved credentials… |
| 10.2 | Corner: keychain locked/unavailable after migration | Credentials locked, not lost; work again when it unlocks | e2e credentials-keychain › keychain-protected credentials are locked, not lost… |
| 10.3 | Corner: no OS secret store at all | Encrypted file used and Settings says so | e2e credentials-keychain › without an OS secret store… |
| 10.4 | macOS Keychain and Windows DPAPI | Same | Manual on macOS/Windows (not testable from Linux CI here) |

**End-to-end tests (real app)**

- migrates saved credentials into the OS keychain on first launch, and the chat keeps working (`e2e/credentials-keychain.e2e.ts`)
- keychain-protected credentials are locked, not lost, while the keychain is unavailable (`e2e/credentials-keychain.e2e.ts`)
- without an OS secret store, credentials use the encrypted file and Settings says so (`e2e/credentials-keychain.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/credentials/__tests__/os-keychain-storage.test.ts` (4 tests): migrates a machine-key file to the keychain on first launch, with no re-entry; is locked, not wiped, when the file needs the keychain and the keychain is unavailable; moves a keychain file it cannot decrypt aside instead of deleting it; falls back to the machine-key file when no OS secret store is available
- `apps/electron/src/main/__tests__/credential-keychain.test.ts` (5 tests): uses the macOS Keychain and Windows DPAPI when safeStorage is available; uses a real Linux secret store (GNOME Keyring, KWallet); does not treat Chromium's basic_text fallback on Linux as a keychain; falls back when safeStorage is unavailable or cannot round-trip; can be turned off with NEXGILE_CREDENTIAL_STORE=file

## #11 [E1-3] Local isolated execution: per-session VM or sandbox with network egress policy

**Audit result:** 🔧 Fixed. MCP servers started by Pages actions ignored "Also run MCP servers in the sandbox". Now they follow it. Sandbox default stays off (Sweety decision pending); macOS/Windows isolation is manual.

**Acceptance criteria**

- Agent shell commands run inside an isolated environment per session instead of on the host: Virtualization.framework on macOS, Hyper-V or WSL2 on Windows, and a KVM, bwrap or container option on Linux.
- Isolation works on Windows. Today `script_sandbox` has no sandbox on Windows (`packages/session-tools-core/src/runtime/script-isolation.ts`).
- stdio MCP servers can run inside the isolated environment (KR-119, Kiro `mcpSandboxing`).
- The session's working directory is available inside the isolated environment so the agent can work on the user's files.
- A network egress policy for agent commands offers blocked, limited and open, plus allow-lists (CW-46, KR-132). It is separate from the existing app-level HTTP proxy setting.
- A status-bar indicator shows the sandbox and network state (KR-132; status bar in E2-7).
- Every checklist row listed above (CW-03, CW-46, KR-119, KR-132) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 11.1 | Sandbox on: agent shell command | Only the working directory is writable; ~/.ssh and secrets hidden | e2e sandbox › agent commands run in the session sandbox… |
| 11.2 | Network policy limited / blocked / open | Applies to the next command; limited allows only the allow-list | e2e sandbox › the network policy from Settings… |
| 11.3 | Claude Agent SDK backend | Bash runs in the same sandbox, or not at all where it cannot | e2e sandbox › the Claude Agent SDK backend… |
| 11.4 | Corner: "Also run MCP servers in the sandbox" on, stdio MCP server tries to write outside the folder and read ~/.ssh | Write refused, ~/.ssh hidden, the server still works | unit session-sandbox.test.ts › runs a local (stdio) MCP server inside the session sandbox when MCP sandboxing is on (real bwrap) + FIXED this audit: Pages actions' MCP pool now follows the setting too (unit pages-mcp-sandbox.test.ts) |
| 11.5 | Corner: "Require sandbox" on and no sandbox available | Commands are refused instead of running on the host | unit session-sandbox.test.ts |
| 11.6 | Status bar shows sandbox and network state | Indicator matches Settings | e2e status-bar |
| 11.7 | macOS (sandbox-exec) and Windows (WSL2 + bwrap) | Same isolation | Manual on macOS/Windows (not testable from Linux CI here); sandbox stays off by default (Sweety decision pending) |
| 11.8 | Corner: `~/.ssh` is a link into another folder, or an agent puts a link to a hidden folder where the next command gets its folder | The keys are hidden at both places, and the link opens nothing | unit linked-places.test.ts (real bwrap; the plans of macOS and Windows) |

**End-to-end tests (real app)**

- agent commands run in the session sandbox: only the working directory is writable and secrets are hidden (`e2e/sandbox.e2e.ts`)
- the network policy from Settings applies to the next command: limited to the allow-list, blocked, open (`e2e/sandbox.e2e.ts`)
- the Claude Agent SDK backend runs Bash in the same sandbox and network policy, or not at all where it cannot (`e2e/sandbox.e2e.ts`)
- KR-16 / KR-132: shows branch, problems, agent state, file and cursor, and the sandbox state (`e2e/status-bar.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/sandbox/__tests__/session-sandbox.test.ts` (8 tests): lets allowed hosts through (HTTP and CONNECT) and refuses the rest; honours NO_PROXY ranges for the upstream; chains allowed tunnels through an upstream proxy; refuses to run a command when no sandbox is available; lets commands change the working directory and session folder only, and hides secrets; separates sessions: each gets its own /tmp; applies the network policy: blocked, limited to the allow-list, and open; runs a local (stdio) MCP server inside the session sandbox when MCP sandboxing is on
- `packages/shared/src/sandbox/__tests__/sandbox-policy.test.ts` (17 tests): normalizes what people type; rejects things that are not hosts; matches exact hosts and wildcard subdomains only; fills in defaults and drops invalid values; mounts the host read-only, hides secrets and keeps the session paths writable, shallow to deep; blocked network gets an empty network namespace and no proxy; limited network starts the bridge to the session proxy before the command; denies writes outside the session paths, hides secrets and allows only the proxy in limited mode; open network adds no network rules; translates drive paths; runs the command under bubblewrap in the Linux VM; limited falls back to blocked; says why commands are not sandboxed; hides credential folders and the app data folder; is sandboxed, and fails loudly rather than falling back, where the SDK can sandbox; has no Bash tool where the SDK cannot sandbox it (Linux without socat, Windows); follows the Pi rules when there is no sandbox at all, and does nothing when off; Settings explains when Claude sessions have no Bash tool
- `packages/shared/src/sandbox/__tests__/multi-root-sandbox.test.ts` (3 tests): keeps the extra folders writable, read when asked (so changes apply to the next command); gives the Claude SDK sandbox every session folder to write in; restarts the Claude query only when the folders change
- `packages/pi-agent-server/src/sandboxed-bash.test.ts` (3 tests): runs the wrapped command with the sandbox environment; runs the command unchanged when the sandbox is off; reports a refused command as an error to the model
- `packages/session-tools-core/src/runtime/script-isolation.test.ts` (2 tests): includes session subpath write allow; includes deny network when requested
- `packages/session-tools-core/src/runtime/sandbox-env.test.ts` (3 tests): strips all blocked credential vars; sets python/uv cache and temp dirs inside data directory; does not add python-specific cache vars for node runtime

## #12 [E1-4] "Always ask" for permanent deletion and protected paths in every mode

**Audit result:** ✅ Pass (Linux). Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates"

**Acceptance criteria**

- Any action that permanently deletes files needs an explicit "Allow" in every permission mode, including Execute (CW-40). A remembered "Always allow" does not skip it.
- This covers deletion by built-in file tools and by shell commands.
- Writes to protected paths always ask: `.git/**`, agent configuration and hook configuration (KR-131).
- Tests cover every mode (Explore, Ask to Edit, Guarded, Execute).
- Every checklist row listed above (CW-40, KR-131) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 12.1 | Delete a file in Execute mode (file tool and rm) | Always asks; "Always allow" is never remembered for deletion | e2e always-ask |
| 12.2 | Corner: write to .git/**, agent config or hook config | Always asks in Manual and Edit automatically, refused in Plan; left to the reviewer in Auto and not asked in Bypass permissions, as in Claude Code | e2e always-ask + unit always-ask.test.ts |
| 12.3 | Corner: deletion hidden in a compound shell command (`a && rm -rf x`, find -delete, git clean) | Detected and asks | unit always-ask.test.ts |
| 12.4 | Deletion in every mode: Manual, Edit automatically, Plan, Auto, Bypass permissions | Same rule in all | unit always-ask.test.ts |
| 12.5 | Corner: the message box after "No" to an action | No suggested next message: a guess there was another way to do what was just refused | unit prompt-suggestions, permission-resolution |
| 12.6 | Corner: the path begins with a variable (`tmp=$(mktemp); …; rm "$tmp"`) | The question names `$tmp` as written, not a file of the project's folder | unit always-ask.test.ts |

**End-to-end tests (real app)**

- deletion and protected-path writes ask even in Execute mode, and are never remembered (CW-40, KR-131) (`e2e/always-ask.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/agent/core/__tests__/always-ask.test.ts` (9 tests): finds deletion by shell commands, however they are wrapped or chained; names the deleted files, resolved against the working directory; leaves commands that do not delete alone; finds MCP tools that delete files or folders; protects .git, agent configuration and hook configuration; catches file-tool writes and shell writes, but not reads; Explore blocks (it never prompts), with a reason; ${mode} asks, cannot be remembered, and a remembered "Always Allow" does not skip it; does not change ordinary calls in Execute

## #13 [E1-5] Unified permission rules with Always allow / Needs approval / Blocked UI

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A rule model with capability, match and effect (deny / ask / allow), like Kiro `permissions.yaml` (KR-129).
- Rules apply per tool and per connector (source).
- A settings UI lists each connector's tools with three states: Always allow, Needs approval, Blocked (CW-35).
- The terminal command prompt offers Allow, Deny, Always allow and Always deny. "Always deny" is saved and enforced on later runs (KR-42).
- Presets are available (KR-129).
- Existing `permissions.json` settings (`allowedMcpPatterns`, `blockedTools`, per workspace or per source) keep working or are migrated.
- `apps/electron/resources/docs/permissions.md` describes the new model.
- Every checklist row listed above (CW-35, KR-42, KR-129) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 13.1 | Command prompt offers Allow, Always Allow, Always Deny, Deny | "Always Deny" saved and enforced on later runs in every mode | e2e permission-rules › "Always Deny"… |
| 13.2 | Settings lists connector tools with Always allow / Needs approval / Blocked, and presets | State saved and enforced | e2e permission-rules › Settings lists connector tools… |
| 13.3 | Corner: an old permissions.json with allowedMcpPatterns / blockedTools | Keeps working (migrated) | unit permissions-config-migration.test.ts |
| 13.4 | Corner: deny and allow rules match the same call | Deny wins | unit permission-rules.test.ts |
| 13.5 | Corner: a saved command rule (`touch *`) and a path outside the connected folders, or a folder that is not trusted | Asks all the same, at every permission level; a rule that names the outside folder itself allows it | unit folder-trust-scope.test.ts |

**End-to-end tests (real app)**

- "Always Deny" saves a rule and later runs are blocked in every mode (KR-42) (`e2e/permission-rules.e2e.ts`)
- Settings lists connector tools with Always allow / Needs approval / Blocked, and presets (CW-35, KR-129) (`e2e/permission-rules.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/agent/core/__tests__/permission-rules.test.ts` (23 tests): matches shell globs, with a trailing " *" also matching the bare command; sees every command of a line, and through sudo/env/sh -c for deny and ask; allows a shell line only when every command is allowed, and never through a wrapper; deny beats ask beats allow; scopes connector rules to their source and matches the tool name; matches API calls as "METHOD /path"; matches file writes by path glob, relative to the working directory or absolute; matches tools by name, regexes, and risk classes; checks your own rules before the preset; turns blockedTools into deny rules, scoped to the source in a source file; a deny rule blocks in every mode, including Execute and Explore; an ask rule prompts in Ask, Guarded and Execute without "Always Allow", and blocks in Explore; an allow rule skips the Ask-mode prompt and the Guarded screen, but not Explore for shell; an allow rule for a connector tool lets it run in Explore, like allowedMcpPatterns; the always-ask class still asks when an allow rule matches; blockedTools in permissions.json are enforced (workspace and source); allowedMcpPatterns keep working; a preset applies (balanced asks before git push even in Execute); suggests a rule for each kind of prompt; prompts carry the suggestion, and a saved rule blocks the next run; keeps other settings in the file and refuses to overwrite a broken one; sets, replaces and clears the rule for one tool; sets and clears the workspace preset
- `packages/shared/src/agent/__tests__/permissions-config-migration.test.ts` (1 tests): merges new bundled defaults into existing installed file and preserves customizations
- `packages/shared/src/agent/core/__tests__/permission-remember.test.ts` (9 tests): keys commands whose flags or arguments decide what they do by the exact argv; keeps read and write operations of resource-first CLIs apart; matches single commands and <command> <subcommand> pairs; keys a write by the folder it goes into; collects every host a curl call contacts; counts schemeless URLs with or without dots, user info and ports; reads the host the way curl does when user info hides another name; refuses to vouch for URLs it cannot parse or cannot see; is null for chains, config or input files, and other commands

## #14 [E1-6] Make Guarded (screened Auto) mode generally available and the default

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Guarded mode works without turning on the decision feature (today it is only active while the decision feature is on: `packages/shared/src/agent/core/guarded-mode.ts`).
- In Guarded mode each action is screened and unsafe actions are blocked (CW-39).
- New sessions start in Guarded mode.
- The mode selector still offers Explore, Ask to Edit, Guarded and Execute (CW-38).
- Every checklist row listed above (CW-39) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 14.1 | New session | Starts in Guarded | e2e guarded-mode |
| 14.2 | Guarded runs a safe command and asks before an unsafe one | As described | e2e guarded-mode |
| 14.3 | Corner: Guarded with the decision feature off | Still screens with the built-in rules | unit guarded-rules.test.ts |
| 14.4 | Corner: unattended (automation) session hits a flagged call | Blocked, not prompted | unit guarded-mode.test.ts |
| 14.5 | Corner: existing workspaces | Migrated once to the Guarded default | unit guarded-default-migration.test.ts |

**End-to-end tests (real app)**

- new sessions start in Guarded mode, which runs safe commands and asks before unsafe ones (CW-38, CW-39) (`e2e/guarded-mode.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/agent/core/__tests__/guarded-rules.test.ts` (9 tests): sees every command in chains, pipes, substitutions, control flow and sh -c; links pipeline stages and keeps redirects; unwraps sudo, env, timeout and friends; lets ordinary development commands through; flags deletion and other hard-to-undo actions; flags actions that reach other people or services; flags changes to the machine outside the project; flags MCP tools that delete or send, but not reads, edits or session bookkeeping; flags API deletes and sends
- `packages/shared/src/agent/core/__tests__/guarded-mode.test.ts` (20 tests): skips read-only calls and built-in session tools; asks, without the model, before a file write outside the project and its session folders; judges session tools that Explore blocks, but not session bookkeeping; leaves computer use to its own per-app prompt; describes writes, MCP mutations and non-GET API calls; leaves the result alone outside Guarded mode, or for non-allow results; screens without the AI model: the built-in rules flag unsafe calls with no host check at all (#14); screens through the full pipeline without the decision feature: Guarded is no longer Ask in disguise; blocks a flagged call instead of prompting when nobody can answer (automations, task runs); does not ask the model about calls the rules already flagged; prompts for an outside write without calling the model; never screens in Execute mode; does not call the model while it is inactive (toggle off or nobody watching); the rules still run; turns a call the model flags into a prompt that cannot be remembered; judges the command the agent asked for and keeps the rewrite for execution; re-decides under the current mode when the mode changes while the check thinks; blocks instead of prompting when the turn stops while the check thinks; never asks for read-only calls, and runs calls the check answered without a known risk; asks when the check gives no answer, fails or answers without a risk list; still blocks rather than asks when the turn stops and the check gives no answer
- `packages/shared/src/agent/__tests__/guarded-permission-mode.test.ts` (6 tests): sits between Ask and Execute in strictness, and clamps children of a Guarded session; parses, names and validates the mode; is always offered next to Explore, Ask to Edit and Execute, and is the default for new sessions (#14, CW-38); runs tool calls like Execute: no Ask-mode prompts, no Explore blocks; never requires Ask-mode bash permission: its prompts come from its screen, with or without the AI model; is part of the default SHIFT+TAB cycle, and of a custom one when listed
- `packages/shared/src/workspaces/__tests__/guarded-default-migration.test.ts` (3 tests): moves an Explore or Ask default to Guarded once and adds Guarded to the SHIFT+TAB cycle; keeps an Execute default; runs only once, so a mode chosen afterwards sticks

## #15 [E1-7] Workspace trust, trusted folders, and confining writes to connected folders

**Audit result:** 🔧 Fixed. Project hook files ran, and project steering files and AGENTS.md reached the model, in folders the user had not trusted. Now they load only after the folder is trusted; the Hooks and Steering panels mark them Untrusted.

**Acceptance criteria**

- Until a workspace is trusted, agents, steering, MCP and skills from it are gated, and shell commands ask (KR-130).
- A trusted-folders list in Settings, where folders can be added and removed (CW-41).
- The agent can access only the folders the user connects (CW-41).
- File writes are confined to connected folders in every mode, including Execute, unless the user widens the scope. Today there are `allowedWritePaths`, but Execute mode is not confined to the folder.
- Every checklist row listed above (CW-41, KR-130) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 15.1 | Untrusted folder: shell commands ask, project agents/steering/MCP/skills gated | Gated until trusted | e2e folder-trust |
| 15.2 | Trusted folders list in Settings: add and remove | Takes effect at once | e2e folder-trust |
| 15.3 | Corner: Execute mode tries to write outside the connected folders | Refused unless the scope is widened | e2e folder-trust + unit folder-trust-scope.test.ts |
| 15.4 | Corner: path escapes through .. or a symlink | Treated as outside | unit folder-trust-scope.test.ts |
| 15.5 | Corner: project hook files (.nexgile/hooks) in an untrusted folder | Not run by any trigger; the Hooks panel shows them as Untrusted with a note; they run once the folder is trusted | FIXED this audit: unit storage.test.ts › untrusted + e2e agent-event-hooks / file-hooks / hook-confirm / starter-hooks (trust the folder first) |
| 15.6 | Corner: project steering files and AGENTS.md in an untrusted folder | Not sent to the model; the Steering panel marks them untrusted | FIXED this audit: unit inclusion.test.ts › untrusted + e2e steering-references / steering-docs (trust the folder first) |
| 15.7 | Corner: app-owned folders (workspace, session folders) | Always trusted | e2e steering (workspace project root) + unit folder-trust-scope.test.ts › always trusts the app folders |
| 15.8 | Corner: a chat is open while its folder is trusted, or no longer trusted | Its `@` menu lists the folder's skills, or no longer lists them, without opening the chat again | e2e folder-trust |
| 15.9 | Corner: a command, or the tools Grep, Glob and Find, goes down into the home folder from a folder above it (`grep -r x /`, `find /home`), or writes the home folder another way (`${HOME}/…`, `/home/*/…`, a variable of the line, `cd /home && ls anna`) (#1806) | Asks in every mode that can ask; `ls /`, `find / -maxdepth 1` and a search in `/etc` do not | unit folder-trust-scope.test.ts › a read that goes down into the home folder from above it |
| 15.10 | Corner: a repository holds what the Claude program would start by itself: `.mcp.json`, `apiKeyHelper`, a status line, hooks or a sub-agent with its own server in `.claude` | Nothing of it starts, in a folder that is trusted and in one that is not; `CLAUDE.md`, `.claude/rules` and `.claude/agents` count once the folder is trusted; what `permissions.deny` forbids stays forbidden ([ADR 0059](../adr/0059-the-claude-program-reads-nothing-of-a-repository.md)) | unit claude-own-files.test.ts (the real program) + claude-md.test.ts |
| 15.11 | Corner: a message names a file with `@/path/of/a/file` | It stays a name; the agent opens it with its tools, which ask as always | unit claude-own-files.test.ts |
| 15.12 | Corner: `AGENTS.md`, a steering file, a rule, a mode, an agent or its prompt file is a link out of the repository | It says nothing; a link to another file of the repository is followed | unit links-out-of-a-repository.test.ts |

**End-to-end tests (real app)**

- untrusted folders ask before commands until trusted, and the agent stays in the connected folders (KR-130, CW-41) (`e2e/folder-trust.e2e.ts`)
- steering files include the files and folders they reference (`e2e/steering-references.e2e.ts`)
- agent-event hooks run their actions, add output to the context and block prompts and tool calls (`e2e/agent-event-hooks.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/agent/core/__tests__/folder-trust-scope.test.ts` (11 tests): adds, lists and removes folders, and trusts what is inside them; always trusts the app folders and sessions without a folder; the list is a protected path the agent must ask to change; commands that change something ask in Guarded and Execute; read-only ones run; "Always Allow" on the prompt remembers the command for the session; project skills and context files are not loaded; finds writes and home-folder reads outside the connected folders; asks in every mode that can ask, including Execute; Explore blocks; the user widens the scope: Always Allow for the folder, trusting it, allowedWritePaths or an allow rule; connects the extra folders like the working directory; lets the agent read and edit files in the extra folders without asking, in every mode
- `packages/shared/src/hooks/__tests__/storage.test.ts` (7 tests): lists project hooks of an untrusted folder but never runs them; trusting the folder turns them on; runs global hooks whatever the project folder; loads valid files and reports invalid ones (lenient); loads nothing without a hooks folder; saves a valid hook, picks free ids, toggles and deletes; refuses to save invalid hooks or ids; appends runs and reads them back per hook, newest first
- `packages/shared/src/steering/__tests__/inclusion.test.ts` (27 tests): finds #name and [steering:name] for existing names only; ignores # inside words and URLs; treats #steering and [steering:*] as a request for the listing; resolves mention tokens to #name; stems plural and verb forms alike; drops stopwords and short words; includes a file when two description keywords appear in the message; needs every keyword when the description has only one; maps paths to project-relative form; extracts [file:] mentions and tool input paths; wraps the raw body with name, scope, inclusion and path; truncates long bodies with a pointer to the file; includes always files (workspace and global) and lists the rest; uses no workspace steering and no project AGENTS.md from an untrusted folder (issue #15, KR-130); includes a manual file referenced by #name or [steering:name]; includes an auto file when the message matches its description; includes a fileMatch file for matching involved files only; lists every steering file on #steering; does not resend unchanged files, and resends after an edit; caps the size of a turn; returns null when there is nothing to add; replaces references with the referenced content when the file is included; leaves out files the agent ignore files exclude; resends the steering file when a referenced file changes; does not count referenced content against the steering size budget, and caps it per turn; keeps references in AGENTS.md as written; includes the global and root AGENTS.md, and nested ones for involved files

## #16 [E1-8] Site allow-lists and block-lists for the built-in browser

**Audit result:** 🔧 Fixed. The site allow/block list was ignored when the agent browsed in the user's own Chrome (#75). Now enforced there too; new unit and e2e tests.

**Acceptance criteria**

- Settings offer a site allow-list and a site block-list for the built-in browser (CW-54).
- The browser pane (`apps/electron/src/main/browser-pane-manager.ts`) and agent control over CDP (`apps/electron/src/main/browser-cdp.ts`) refuse navigation to blocked sites.
- When an allow-list is set, navigation is limited to the listed sites.
- Both user navigation and agent navigation are covered.
- Every checklist row listed above (CW-54) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 16.1 | Block-list: address bar, link, redirect, frame, pop-up | All refused | e2e browser-site-policy › the block-list refuses… |
| 16.2 | Allow-list set | Only listed sites open; survives restart | e2e browser-site-policy › an allow-list limits… |
| 16.3 | Agent navigates to a blocked site | Refused and told why | e2e browser-site-policy › the agent cannot navigate to a blocked site… |
| 16.4 | Corner: agent browses in the user's own Chrome (extension, #75) and goes to a blocked site | Refused there too, with the same reason | FIXED this audit: NEW e2e chrome-extension › the site block-list also applies when the agent uses the user's Chrome |
| 16.5 | Corner: invalid pattern, IDN, port and path patterns, block wins over allow | Handled per the pattern table | unit browser-site-policy.test.ts |

**End-to-end tests (real app)**

- the block-list refuses a site typed in the address bar, linked, redirected to, framed or opened as a pop-up (CW-54) (`e2e/browser-site-policy.e2e.ts`)
- an allow-list limits the browser to the listed sites and survives a restart (CW-54) (`e2e/browser-site-policy.e2e.ts`)
- the agent cannot navigate to a blocked site and is told why (CW-54) (`e2e/browser-site-policy.e2e.ts`)
- the agent browses in the user's own Chrome through the extension (CW-53) (`e2e/chrome-extension.e2e.ts`)
- the site block-list also applies when the agent uses the user's Chrome (CW-54 with CW-53) (`e2e/chrome-extension.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/config/__tests__/browser-site-policy.test.ts` (16 tests): parses the documented forms; rejects patterns that cannot be a site; lists skip blanks and # comments and report the bad entries; splits the Settings text by lines and commas; allows everything when both lists are empty; a bare host matches the site and its subdomains, not look-alikes; *.host matches subdomains only; paths match at segment boundaries; scheme patterns need the exact host and scheme; ports match explicitly or by the scheme default; an allow-list limits browsing to its sites, and the block-list wins; explains the refusal with the host and the matching rule; never applies to non-web URLs; * blocks every site; trims, drops blanks and duplicates, tolerates junk; names the invalid entries of each list; round-trips through config.json, refuses invalid patterns and removes the key when empty
- `apps/electron/src/main/__tests__/browser-pane-manager.test.ts` (105 tests): creates and lists instances; is idempotent when explicit ID already exists; allows http(s) popups with shared browser partition; denies app deep-link popups and forwards to deep-link handler; destroys child popups when parent instance is destroyed; destroys instances; destroys instance via toolbar destroy IPC handler; emits removed callback exactly once when destroy triggers closed; ignores late state events after instance was removed; binds and unbinds sessions; createForSession returns canonical bound instance; getOrCreateForSession reuses existing instance; createForSession reuses an unbound manual window before creating new; createForSession with workspaceId stamps the field on a new instance; createForSession without workspaceId defaults to null; manual createInstance with no options leaves workspaceId null (unbound window); manual createInstance accepts workspaceId option (TopBar manual open); reusing an unbound manual window adopts the new binder workspace; bindSession with workspaceId overwrites the instance workspaceId; setAgentControl backfills workspaceId when previously null; toInfo emits workspaceId on the DTO; does NOT reuse an unbound session window from another workspace; DOES reuse an unbound window within the same workspace (next-turn case); lets any workspace adopt a truly unbound (workspaceId=null) manual window; does NOT reuse a workspaceId=null unbound window when allowReuseManual=false; navigate normalizes hostnames to https; navigate treats plain text as search query; clears navigation timeout timer on success; focus brings the instance window to front; dedupes repeated focus calls before the toolbar is ready; cancels deferred pre-ready focus when hide happens first; user close hides window and keeps instance alive; does not intercept close when destroy is explicit; still destroys instance when cleanup throws; emits removed callback when window closes; retries toolbar load and recovers; loads toolbar fallback page after retry exhaustion; captures and filters console entries; applies observer theme signal and skips regular console logging for it; dedupes repeated observer theme signals; ignores observer theme signals from stale token; clears theme on explicit null sentinel signal; replays toolbar state with theme color when window is shown; replays full toolbar state when toolbar renderer finishes loading; does not mark toolbar ready for about:blank did-finish-load; marks toolbar ready for fallback data page did-finish-load; keeps focus deferred until a valid toolbar document loads; runs early theme extraction shortly after navigation; clears pending in-page theme timer on full navigation; throws when screenshot capture returns empty NativeImage; throws when screenshot capture returns empty PNG buffer; recovers screenshot via transparent inactive reveal and restores hidden state (${platform}); recovers screenshot by parking the window beyond every display and restores it (linux); throws when region screenshot capture returns empty NativeImage; throws when region screenshot capture returns empty PNG buffer; captures screenshot region from ref target; captures screenshot region from selector target; throws for ambiguous screenshot region target modes; throws when selector target cannot be resolved; throws when resolved region is outside viewport; resizes browser window viewport and returns effective applied size; returns effective viewport size when min window constraints apply; lets one open sign-in popup serve every window; tells the agent what a click did with popups; recognizes sign-in popup URLs; skips the empty-state page and keeps only the current site; annotates the elements on screen, not the first ones in the document; lets the page render for the capture and throttles it again afterwards; keeps the page rendering while an agent controls the window; skips hidden captures of a page that is not painting and reveals it briefly instead; parks the window beyond every display on Linux instead of making it transparent; warns when even a reveal produced no new frame; setAgentControl activates native overlay on bound instance; keeps native overlay visible for active session control; emits state change when agent control is set and cleared; reapplies native overlay after did-stop-loading while control is active; reapplies native overlay after hide/show while control is active; setAgentControl uses fallback label when no intent; setAgentControl uses default label when no metadata; clearAgentControl dismisses native overlay; clearAgentControl is a no-op when not active; clearVisualsForSession resets agent control state; setAgentControl ignores unbound sessions; navigate does not trigger overlay by itself; gives no verdict while the page is loading; does not flag a sparse page that shows no challenge; reports a challenge only after a second look confirms it; drops a verdict that does not hold on the second look; gives no verdict when the URL changes while facts are collected; gives no verdict when the page script fails or the instance is gone; clickElement records failed lastAction on error; fillElement records failed lastAction on error; selectOption records failed lastAction on error; unregisters a popup whose window is already destroyed when closed fires; terminating the parent after closing a popup removes the instance and allows a fresh one; tears down a parent whose still-registered popup was destroyed out of band; removes the instance even when a teardown step throws; resolves instances by page webContents id without touching destroyed webContents; navigate refuses a blocked site with a clear error, and the refused load explains why; an allow-list limits navigation to the listed sites, and the block-list wins over it; an allowed address that redirects to a refused site fails with the policy error; cancels page and frame requests to refused sites in the browser session (links, redirects, popups, CDP); explains a refused link or redirect in the page, and leaves other load failures alone; a new policy reloads a page that is already open on a now-refused site; never refuses the app's own pages

## #17 [E1-9] Approved-variable list for ${VAR} expansion in MCP config

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- `${VAR}` references in MCP configuration expand only variables on an approved list (KR-113).
- A reference to a variable that is not approved is not expanded, and the user is told why.
- The user can view and edit the approved list.
- The existing filtering of sensitive env vars for stdio MCP servers (README "Security") stays in place.
- Every checklist row listed above (KR-113) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 17.1 | ${VAR} in MCP config with an approved variable | Expanded | e2e mcp-env-allowlist |
| 17.2 | Variable not on the list | Not expanded; user and agent told why | e2e mcp-env-allowlist |
| 17.3 | Edit the approved list in Settings | Saved and applied | e2e mcp-env-allowlist |
| 17.4 | Corner: sensitive env vars for stdio servers | Still filtered | unit mcp-env-expansion.test.ts |

**End-to-end tests (real app)**

- KR-113: only approved variables expand in MCP config, and the user and agent are told why (`e2e/mcp-env-allowlist.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/config/__tests__/mcp-env-expansion.test.ts` (19 tests): holds locations and locale settings, and no usual secrets; matches names ignoring case, and prefixes ending in *; never treats a lone * or an invalid entry as approving anything; validates names and prefixes; normalizes: trims, drops blanks, comments and duplicates (ignoring case); splits the Settings text box on lines, commas and spaces, skipping comment lines; expands approved variables, including prefix matches; leaves a variable that is not approved as written and reports it; does not use the fallback of a variable that is not approved; reports an approved variable that is not set, unless a fallback is given; ignores text that is not a reference; looks names up ignoring case only when asked (Windows); expands command, args, env, url and header values, and returns a copy; expands a secret once the user approves it; expands nothing with an empty list; lists every reference with whether it is approved, without reading values; names the variables, fields and the Settings location, never a value; uses the plural for several variables; starts from the default list, round-trips through config.json, refuses invalid names and resets
- `packages/shared/src/sources/__tests__/server-builder-env-expansion.test.ts` (3 tests): stdio: approved variables expand, others stay as written and are reported; http: url and static headers expand; the bearer token still wins; buildAll builds the source and returns a warning naming the variable to approve
