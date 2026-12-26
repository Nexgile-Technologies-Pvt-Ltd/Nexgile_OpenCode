# E9. Plugins, marketplaces, extensions and agents

Test scenarios for issues #62 to #69. See [README.md](README.md) for how to run them and what each result means.

## #62 [E9-1] Plugin package format bundling skills, sources and agents

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- A plugin package bundles skills, sources (MCP and API) and agents (CW-24). Today skills can auto-enable sources (`requiredSources` in `packages/shared/src/skills/types.ts`), but there is no package format.
- A plugin can be activated by keyword (KR-121, like Kiro Powers: `plugin.json` + skills + `mcp.json`).
- A "create plugin" flow lets the agent build a plugin from a prompt (CW-27).
- An installed plugin can be customized in the app (CW-28).
- Every checklist row listed above (CW-24, CW-27, CW-28, KR-121) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 62.1 | Install a plugin bundle (skills, commands, agents, MCP and API sources), customize it, activate it by keyword, run its command | Everything in the bundle works; keyword activation is case-insensitive whole-word | e2e plugins › installs a plugin bundle… |
| 62.2 | Create a plugin with the agent from Settings, then uninstall it | Plugin registered in place; uninstall removes folder, record and the sources it created | e2e plugins › creates a plugin with the agent… + unit plugins.test.ts › uninstall removes the folder… |
| 62.3 | Corner: manifest paths that leave the plugin folder, invalid name, agent without description | Rejected with a reason, nothing installed | unit plugins.test.ts › rejects paths that leave the plugin folder… / rejects an invalid plugin name |
| 62.4 | Corner: second install with the same name; source slug already used by the user | Refused unless overwriting; never takes the user's slug | unit plugins.test.ts › refuses a second install… / does not take a source slug… |
| 62.5 | Corner: Git URL / .plugin upload that is broken, unsafe or holds several plugins | Clear error or asks which folder; zip-slip paths rejected | unit remote-install.test.ts › rejects unsafe input / rejects other files, broken zips and unsafe paths / asks for a folder… |
| 62.6 | Corner: security scan blocks the plugin | Install stops and leaves nothing behind | unit plugins.test.ts › blocks the install when the scan says so… |

**End-to-end tests (real app)**

- installs a plugin bundle, customizes it, activates it by keyword and runs its command (`e2e/plugins.e2e.ts`)
- creates a plugin with the agent from Settings and uninstalls a plugin (`e2e/plugins.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/plugins/__tests__/plugins.test.ts` (19 tests): reads a Claude Code manifest; reads a Kiro power: root plugin.json, POWER.md frontmatter and body; rejects paths that leave the plugin folder and agents without a description; rejects an invalid plugin name; installs a plugin with skills, commands, agents and MCP + API sources; refuses a second install of the same name unless overwriting, and keeps customization on overwrite; does not take a source slug a user source already uses; blocks the install when the scan says so and leaves nothing behind; installs a Kiro power; uninstall removes the folder, the record and the sources the plugin created; registers a plugin the agent wrote in place; lists plugin skills (lowest priority) that also require the plugin sources; drops skills of disabled plugins and skills turned off by customization; matches whole words and phrases, case-insensitively; activates by keyword, by customized keyword, always, never when manual or disabled; builds a context block naming skills, commands, agents and sources; expands $ARGUMENTS and positional arguments, or appends arguments; lists and resolves plugin commands and skills; plans a turn: command prompt, keyword activation and sources
- `packages/shared/src/plugins/__tests__/remote-install.test.ts` (14 tests): reads GitHub page URLs with a branch and folder; accepts clone URLs, a #ref suffix and explicit overrides; rejects unsafe input; clones the folder, records the commit, and finds updates; asks for a folder when the repository holds several plugins; reports a clone failure; refuses a plugin with an unexpected name; installs a .plugin file with the plugin in a top folder; names a plugin without manifest after the file; rejects other files, broken zips and unsafe paths; sees changes in the source folder and reinstalls them; cannot check uploads; reads agents whose frontmatter is not strict YAML; finds the single plugin folder
- `packages/session-tools-core/src/handlers/plugin-validate.test.ts` (7 tests): rejects a bad plugin name without calling the backend; says so when plugins are not available; reports what a registered plugin provides; lists the problems of an invalid plugin; reports security scan findings and the pending review; says when the policy keeps a flagged plugin off; adds nothing for a clean scan

## #63 [E9-2] In-app catalog to discover and install plugins and MCP servers

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- An in-app directory to discover plugins and add them (CW-25).
- A custom plugin file can be uploaded and installed (CW-26).
- A curated catalog of connectors, with a per-task toggle (CW-34).
- An MCP server directory and enterprise registry (KR-120).
- Install from the catalog, a GitHub URL or a local folder; check for updates; uninstall (KR-122).
- Every checklist row listed above (CW-25, CW-26, CW-34, KR-120, KR-122) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 63.1 | Discover plugins and connectors in the in-app catalog and turn a connector on for one task | Listed and usable | e2e catalog › discovers plugins and connectors… |
| 63.2 | Install from a Git repository and an uploaded file, update, uninstall | As described | e2e catalog › installs plugins from a Git repository… |
| 63.3 | Organization-managed enterprise registry | Only the managed registry is used | e2e catalog › uses an enterprise registry… |
| 63.4 | Corner: offline when the registry is fetched | Falls back to the cached copy; curated list still shown | unit catalog.test.ts › fetches an http registry and falls back to the cached copy when offline |
| 63.5 | Corner: registry with bad entries | Valid entries kept, bad ones reported | unit catalog.test.ts › keeps valid entries and reports bad ones |

**End-to-end tests (real app)**

- installs plugins from a Git repository and an uploaded file, updates and uninstalls them (`e2e/catalog.e2e.ts`)
- discovers plugins and connectors in the directory and turns a connector on for one task (`e2e/catalog.e2e.ts`)
- uses an enterprise registry managed by the organization (`e2e/catalog.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/catalog/__tests__/catalog.test.ts` (7 tests): keeps valid entries and reports bad ones; ships a valid curated registry; lists the curated registry offline and adds a file registry; fetches an http registry and falls back to the cached copy when offline; applies managed settings from an organization; installs a plugin entry and adds connectors as workspace sources; turns curated MCP entries into source configs

## #64 [E9-3] Third-party plugin marketplaces from Git repositories

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- The user can add a marketplace from a Git repository, and curated marketplaces are available (CW-29).
- Plugins from an added marketplace appear in the catalog (E9-2).
- Every checklist row listed above (CW-29) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 64.1 | Add a marketplace from a Git repository; install, update; remove the marketplace | Plugins stay after the marketplace is removed | e2e marketplaces › adds a marketplace from a Git repository… (CW-29) |
| 64.2 | Organization locks a marketplace, forbids others and stops custom ones | Enforced in the UI | e2e marketplaces › the organization adds a locked marketplace… (CW-29) |
| 64.3 | Corner: the same repository written differently (shorthand vs URL) | Recognised as the same marketplace | unit marketplaces.test.ts › spots the same repository written differently |
| 64.4 | Corner: file is not a marketplace / unreachable repo | Clear error | unit marketplaces.test.ts › rejects files that are not a marketplace / gives clear errors |

**End-to-end tests (real app)**

- adds a marketplace from a Git repository; its plugins install, update and stay after it is removed (CW-29) (`e2e/marketplaces.e2e.ts`)
- the organization adds a locked marketplace, forbids others and stops custom ones (CW-29) (`e2e/marketplaces.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/marketplaces/__tests__/marketplaces.test.ts` (14 tests): reads relative, github, url and git-subdir sources and skips the rest; rejects files that are not a marketplace; reads GitHub shorthand, Git URLs and local folders; explains what it accepts; spots the same repository written differently; adds a marketplace from a Git repository and lists its plugins in the catalog; installs, updates and keeps plugins after the marketplace is removed; refreshes (pulls) a marketplace and shows new plugins; turns a marketplace off and on; reads a local folder marketplace in place; gives clear errors; lists curated marketplaces off by default; removing one turns it off; adds and locks marketplaces, hides curated ones and stops custom ones; forbids blocked marketplaces

## #65 [E9-4] Two-way import and sync with Claude Code skills and plugins

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Skills and plugins sync to and from Claude Code continuously (CW-32). Today the agent can import Claude Code skills and MCP config once, with no ongoing sync.
- Every checklist row listed above (CW-32) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 65.1 | Sync skills and plugins with Claude Code both ways while the app runs | Changes flow in the allowed direction(s) | e2e claude-code-sync › syncs skills and plugins with Claude Code both ways… (CW-32) |
| 65.2 | A malicious Claude Code skill | Held for security review, not synced | e2e claude-code-sync › holds a malicious Claude Code skill… (CW-36) |
| 65.3 | Corner: Claude Code not installed; CLAUDE_CONFIG_DIR set | Nothing found, no error; the env folder is honoured | unit claude-code-sync.test.ts › finds nothing and does not throw… / honours CLAUDE_CONFIG_DIR |
| 65.4 | Corner: both sides changed; a removed item | Newer side wins; only removals of untouched sync copies propagate; never copied back | unit claude-code-sync.test.ts › lets the newer side win… / propagates removals only… / does not copy a removed item back… |

**End-to-end tests (real app)**

- syncs skills and plugins with Claude Code both ways while running (CW-32) (`e2e/claude-code-sync.e2e.ts`)
- holds a malicious Claude Code skill for a security review instead of syncing it (CW-36) (`e2e/claude-code-sync.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/claude-code-sync/__tests__/claude-code-sync.test.ts` (25 tests): finds nothing and does not throw when Claude Code is not installed; lists user skills and leaves plugin folders out; reads installed_plugins.json v1 and v2, settings, skills-dir and synced plugins; honours CLAUDE_CONFIG_DIR; reads user MCP servers from ~/.claude.json and skips unusable entries; keeps a complete file; fills the name from the folder and the description from the first paragraph; copies new items in the allowed direction only; adopts identical copies and flags different never-synced copies as a conflict; copies one-sided changes; lets the newer side win when both changed, or the only allowed direction; propagates removals only of copies the sync created and nobody changed; does not copy a removed item back until its original changes; imports skills and plugins, maps them, and writes workspace edits back; exports workspace skills and plugins in Claude Code's layout; follows the direction setting; resolves edits on both sides by last modified, keeping a backup; reports different never-synced copies as a conflict until the user picks a side; propagates deletions conservatively; never overwrites an unrelated Claude Code folder of the same name; imports Claude Code MCP servers as workspace sources and follows their changes; syncs project skills between .claude/skills and .agents/skills; watches for new folders that do not exist yet; picks up a new Claude Code skill without a restart; stays idle while sync is off
- `packages/shared/src/claude-code-sync/__tests__/security-review.test.ts` (6 tests): imports clean and low-only items as before and keeps their scan; holds a malicious skill for review instead of importing it, and imports it once accepted; keeps declined content out until it changes in Claude Code; holds a malicious plugin and installs it through the plugin installer once accepted; follows a policy that forbids installing critical findings anyway; scans project skills too

## #66 [E9-5] Security scanning of plugins and skills on install

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Plugins and skills are scanned for security issues when installed, and the result is shown before install completes (CW-36).
- Every checklist row listed above (CW-36) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 66.1 | Scan plugins and skills before install: clean passes, findings reviewed | Clean installs straight away; findings wait for the user | e2e security-scan › scans plugins and skills before install… (CW-36) |
| 66.2 | Organization forbids installing critical findings | Install / turn-on refused | e2e security-scan › an organization policy can forbid… (CW-36) |
| 66.3 | Corner: prompt injection, invisible Unicode, base64 decode-and-run, secrets exfiltration, hidden HTML comments, sudo, plain-http servers, native binaries, escaping symlinks | Each flagged at the right severity; ordinary prose not flagged | unit scanner.test.ts (20 tests) |
| 66.4 | Corner: approval reused for changed content | An approval only covers the exact content hash | unit install-gate.test.ts › does not take an acceptance for other content |

**End-to-end tests (real app)**

- scans plugins and skills before install: clean passes, findings are reviewed (CW-36) (`e2e/security-scan.e2e.ts`)
- an organization policy can forbid installing or turning on critical findings anyway (CW-36) (`e2e/security-scan.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/security-scan/__tests__/scanner.test.ts` (20 tests): passes a plugin with skills, commands, agents and an https MCP server; does not flag ordinary prose about instructions, http on localhost or a BOM; gives the same hash for the same content and a different one after a change; flags instructions to ignore the system prompt and to hide things from the user; flags invisible Unicode tag characters, bidi controls and zero-width characters; flags long base64 blobs and decode-and-run; flags instructions to send secrets and request-capture endpoints; flags instructions hidden in an HTML comment; flags ${label}; flags sudo in scripts but not in documentation; flags remote servers over plain http but not on localhost; flags shell wrappers, programs outside the package and packages run from a URL; reads the servers of a plugin package; flags native binaries by content and by extension; flags a symlink that escapes the package as critical; flags oversized files and archives; flags commands and agents asking for every tool, and reports unrestricted shell as low; flags hooks, and dangerous commands inside them; scans a standalone skill folder; maps severities to a verdict and the policy to a decision
- `packages/shared/src/security-scan/__tests__/install-gate.test.ts` (12 tests): installs a clean plugin straight through and keeps the scan with the record; stops a malicious plugin for review, leaves nothing behind, then installs it when accepted; does not take an acceptance for other content; follows a policy that forbids installing critical findings anyway; scans uploads; keeps a plugin with findings off until the user approves that content; turns a clean agent plugin on right away; refuses to approve critical findings when the policy forbids it; installs a clean skill folder into the workspace skills; stops a skill with findings until accepted, and forgets the scan when the skill is deleted; installs a skill from an uploaded zip; reads security.allowOverride from the managed catalog file

## #67 [E9-6] VS Code-compatible extension host (Open VSX)

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- VS Code-compatible extensions can be installed and run, for example from an Open VSX registry (KR-08).
- A custom extension registry can be set by policy (KR-08).
- Every checklist row listed above (KR-08) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 67.1 | Install an extension from the policy registry (Open VSX) and run it in the code editor | Commands and providers work in the editor | e2e extensions |
| 67.2 | Corner: download from a non-registry or http URL | Refused | unit extensions.test.ts › downloads only from the registry or over https |
| 67.3 | Corner: .vsix with entries that leave the folder or without a manifest | Rejected | unit extensions.test.ts › skips zip entries that leave the folder… |
| 67.4 | Corner: extension not on the organization allow-list | Install refused | unit extensions.test.ts › applies the policy to installs |

**End-to-end tests (real app)**

- installs an extension from the policy registry and runs it in the code editor (`e2e/extensions.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/extensions/__tests__/extensions.test.ts` (24 tests): reads an extension package.json with its NLS strings; rejects manifests without an id; checks paths, activation, keys and engines; reads the keys from JSON, plist and registry values; lets the first source that sets a key win; allows extensions by id, publisher or *; parses Group Policy registry values; reads NEXGILE_POLICY_FILE and the machine file for the platform; searches and looks up extensions; downloads only from the registry or over https; installs a .vsix, keeps its enabled state on update and removes the old version; skips zip entries that leave the folder and rejects packages without a manifest; applies the policy to installs; copies an unpacked folder (VS Code) and uninstalls; finds VS Code extensions, newest version first; installs from the registry under the policy; keeps the registry, configuration and color theme choices; removes folders an interrupted install left behind; collects languages, grammars, themes, snippets, commands and keybindings of enabled extensions; loads a theme with its include as a Monaco theme; keeps file reads inside the extension folder; reads snippets with scopes and filters them by language; converts colors and token rules; converts language-configuration.json
- `apps/electron/src/extension-host/__tests__/extension-host.test.ts` (12 tests): activates on the language and registers its commands and providers; runs a command that asks the user and edits the active editor; runs a text editor command on the selection, or the whole document; shows a quick pick and uses the answer; reads settings the user changed and tells extensions about the change; answers completion, hover and formatting requests through the extension providers; reports an unknown command as an editor command for the app; persists globalState between activations; matches document selectors like VS Code; matches globs for findFiles; sends API values as plain data; parses manifests with NLS placeholders

## #68 [E9-7] Custom agents with an agent selector and /agent commands

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Custom agents are defined in `.nexgile/agents/*.md` or `*.json` with model, tools, permissions, resources and hooks (KR-123). Kiro agents also set MCP servers and a welcome message.
- An agent selector groups Built-in, User and Workspace agents, and a default can be set (KR-28). Today the SDK reads `.claude/agents` only for sub-agents.
- Each custom agent can be called as `/agent-name` (KR-49).
- Every checklist row listed above (KR-28, KR-49, KR-123) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 68.1 | Custom agents: picker groups, instructions, tools, hooks, /agent-name commands, default agent | As described | e2e custom-agents |
| 68.2 | Corner: invalid fields in an agent file | Reported; the agent is not loaded | unit custom-agents.test.ts › reports invalid fields instead of loading the agent |
| 68.3 | Corner: tool outside the agent's allow-list | Blocked | unit custom-agents.test.ts › blocks tools outside the allow-list and denied tools |
| 68.4 | Corner: workspace and user agent with the same name | Workspace wins | unit custom-agents.test.ts › lists built-in, user and workspace agents; workspace overrides user |
| 68.5 | Corner: a name with accents or in another script (`Preis-Prüfer`, `望`) | The command keeps the letters (`/preis-prufer`); without any the person types one | unit custom-agent-id.test.ts |

**End-to-end tests (real app)**

- custom agents: picker groups, instructions, tools, hooks, /agent-name commands and a default (`e2e/custom-agents.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/custom-agents/__tests__/custom-agents.test.ts` (11 tests): derives a lowercase slug from the file name; reads every field from Markdown front matter, with the body as the prompt; reads JSON, Kiro aliases and a file:// prompt; reports invalid fields instead of loading the agent; lists built-in, user and workspace agents; workspace overrides user; creates a new agent file from the template and refuses duplicates; includes instructions and resources, with globs and limits; adds nothing for the default agent; blocks tools outside the allow-list and denied tools; allows listed tools, auto-approves `allow`, and keeps app tools; selects a known agent and keeps the rest of the message
- `packages/shared/src/agents/__tests__/agents.test.ts` (8 tests): has Default, Spec and Bug Fix; stores the default agent as undefined; the Spec agent teaches the workflow at the absolute specs path of the project root; the default agent adds nothing; is appended to the system prompt only for the Spec agent (both backends build it here); switch notices carry the new agent instructions or revoke them; has its own prompt section with the bugfix.md sections; writes the whole spec in one pass, without approval steps

## #69 [E9-8] Workspace and user mcp.json, and nexgilecode:// install links

**Audit result:** 🔧 Fixed. Source config.json was written in place, so a reader could see half-written JSON (seen as a flaky e2e). Now written atomically. Cold-launch link on Windows: see the "Fix the 13 UI gap candidates" thread.

**Acceptance criteria**

- Workspace and user `mcp.json` files configure MCP servers, with command-palette shortcuts to open them (KR-110). Today each source has its own `config.json` per workspace.
- `nexgilecode://` install links install an MCP server after a confirmation dialog (KR-116). Today deep links only navigate.
- Every checklist row listed above (KR-110, KR-116) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 69.1 | Install MCP servers from nexgilecode:// links after confirmation | Dialog shows the server; added only on confirm | e2e mcp-config › installs MCP servers from nexgilecode:// links after confirmation |
| 69.2 | Open user/workspace mcp.json from the palette; edits are followed | Sources update live | e2e mcp-config › opens the mcp.json files… |
| 69.3 | Link that launches the app (cold start) | Install dialog shown | e2e mcp-config › shows the install dialog for a link that launches the app (Windows result owned by the "Fix the 13 UI gap candidates" thread) |
| 69.4 | Corner: link without a usable server; mcp.json that does not parse | Refused / sources kept until it parses; other files never touched | unit mcp-config.test.ts › refuses links without a usable server / keeps sources while their file does not parse… |
| 69.5 | Corner: upstream craftagents:// scheme | Not handled | unit deep-link-scheme.test.ts › does not handle the upstream craftagents:// scheme |

**End-to-end tests (real app)**

- installs MCP servers from nexgilecode:// links after confirmation (`e2e/mcp-config.e2e.ts`)
- opens the mcp.json files from the palette and follows edits to them (`e2e/mcp-config.e2e.ts`)
- shows the install dialog for a link that launches the app (`e2e/mcp-config.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/mcp-config/__tests__/mcp-config.test.ts` (11 tests): reads local and remote servers in the Kiro / Claude Code format, with comments; skips bad entries with a reason and rejects files that are not mcp.json; turns user and workspace servers into sources; workspace entries win; follows edits, "disabled", and removals; keeps the user's on/off choice otherwise; keeps sources while their file does not parse, and never touches other sources; gives a server whose name is taken by another source its own slug; round-trips a link built for a server; accepts URL-encoded JSON, base64 JSON and a one-server mcp.json; refuses links without a usable server; adds the server to an mcp.json, keeping what is there, and refuses broken files; creates a missing mcp.json from the template
- `apps/electron/src/main/__tests__/deep-link-scheme.test.ts` (7 tests): parses compound view routes; parses MCP install links (#69); parses action routes with and without a workspace; leaves OAuth callbacks to the auth handler; does not handle the upstream craftagents:// scheme; is declared for the installers (macOS Info.plist, Linux .desktop); is the runtime default registered with setAsDefaultProtocolClient
