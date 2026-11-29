# Plugins Guide

A plugin is a folder that bundles **skills**, **sources** (MCP servers and REST APIs), **slash commands** and **sub-agents**, and switches on by **keyword**. The layout is the Claude Code plugin layout, so a Claude Code plugin installs as is; Kiro Powers files (`plugin.json` or `POWER.md` plus `mcp.json`) work too.

## Where plugins live

```
{workspace}/plugins/{name}/
├── .claude-plugin/plugin.json   # Manifest (or plugin.json at the folder root)
├── POWER.md                     # Optional: instructions added when the plugin activates
├── skills/{slug}/SKILL.md       # Skills, same format as workspace skills (see skills.md)
├── commands/{command}.md        # Slash commands, run as /{name}:{command}
├── agents/{agent}.md            # Sub-agents
├── .mcp.json                    # MCP servers (Claude Code format; mcp.json also works)
└── sources/{slug}/config.json   # Sources in the Nexgile format (API, MCP or local; see sources.md)
```

`{name}` is the plugin name: lowercase letters, digits and hyphens. The folder name and the manifest `name` must be the same.

Install state (on/off, where the plugin came from, the user's customizations) is kept in `{workspace}/plugins/.installed.json`. Do not edit it; the app manages it.

## Manifest: plugin.json

```json
{
  "name": "github-tools",
  "displayName": "GitHub Tools",
  "version": "1.0.0",
  "description": "Review pull requests and triage issues",
  "author": { "name": "Your Name" },
  "keywords": ["github", "pull request", "PR"],
  "activation": "keyword"
}
```

| Field | Required | Meaning |
|-------|----------|---------|
| `name` | yes | Plugin name and command prefix |
| `displayName` | no | Name shown in the app |
| `version`, `description`, `author`, `homepage`, `repository`, `license` | no | Shown in the app |
| `keywords` | no | Words or phrases that activate the plugin when a message mentions them (whole words, any case) |
| `activation` | no | `keyword` (default), `always` (every turn) or `manual` (only when a command or skill is run) |
| `icon` | no | Emoji or URL |
| `commands`, `agents`, `skills` | no | Extra files or folders, relative to the plugin folder (must stay inside it) |
| `mcpServers` | no | Path to an MCP config file, or the servers inline |
| `hooks` | no | Hooks in Claude Code's shape, inline, or the path(s) of hooks files, read in addition to `hooks/hooks.json` |

## Hooks

A plugin's hooks run in every session of the workspace while the plugin is
enabled, in Claude and Pi sessions alike, with Claude Code's events, payload,
exit codes and JSON answers (see the Hooks guide, "Claude Code hooks"). They
come from `hooks/hooks.json` in the plugin folder and from the manifest's
`hooks`. As in Claude Code, the manifest's `hooks` adds to `hooks/hooks.json`
rather than replacing it, and a file listed twice is read once:

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "Bash", "hooks": [{ "type": "command", "command": "${CLAUDE_PLUGIN_ROOT}/hooks/guard.sh" }] }
    ]
  }
}
```

- `${CLAUDE_PLUGIN_ROOT}` is the plugin's folder: replaced in a command with
  `args`, and set in the environment of a shell command.
- Each hook is named `<plugin>/claude-<event>-<group>-<handler>` and is listed
  in the Hooks panel with the plugin's name and the **Claude format** badge.
- A blocking `UserPromptSubmit` hook stops the turn and shows its reason; a
  `PreToolUse` hook can refuse a tool call before any approval card.
- You installed the plugin, so its hooks need no separate approval, but they
  can only refuse: a plugin hook's `allow` never approves a tool call.
- Disabling or removing the plugin stops its hooks at once, in running sessions
  too.

## Keyword activation

When the user's message contains one of the plugin's keywords, the plugin activates for that turn:

- its sources are enabled for the session, and
- a `<plugin_activation>` block lists its skills (with the SKILL.md to read), commands and sub-agents.

Pick keywords that are specific to the plugin's domain ("stripe", "invoice"), not common words.

## Skills

Same format as workspace skills (see skills.md): `skills/{slug}/SKILL.md` with `name` and `description` frontmatter. The user runs them as `/{slug}` or mentions them. A plugin skill also enables the plugin's sources when it runs. A workspace or project skill with the same slug takes precedence.

## Commands

`commands/{command}.md`, run as `/{plugin}:{command} arguments`. The body is the prompt. `$ARGUMENTS` is replaced by everything after the command, `$1`…`$9` by single arguments; without them, the arguments are appended.

```markdown
---
description: Review a pull request by number
argument-hint: "[pr-number]"
---
Review pull request #$1. Check tests, naming and error handling, then summarize.
```

## Sub-agents

`agents/{agent}.md`. `description` is required: it says when to delegate to the agent. The body is the agent's system prompt. The agent id is `{plugin}:{agent}`.

```markdown
---
name: triager
description: Triages new GitHub issues and suggests labels
tools: Read, Grep
---
You triage GitHub issues. For each issue, ...
```

## Sources

**MCP servers** go in `.mcp.json`, in the Claude Code format. `${CLAUDE_PLUGIN_ROOT}` is replaced by the plugin folder.

```json
{
  "mcpServers": {
    "github": { "type": "http", "url": "https://api.githubcopilot.com/mcp/", "authType": "oauth" },
    "local-tool": { "command": "${CLAUDE_PLUGIN_ROOT}/bin/server", "args": ["--stdio"] }
  }
}
```

Remote servers take `"authType": "oauth" | "bearer" | "none"` (default `none`).

**REST APIs** (and MCP servers that need Nexgile-specific settings) go in `sources/{slug}/config.json`, in exactly the format of workspace sources (see sources.md), with an optional `guide.md` next to it.

When the plugin is installed, each of these becomes a workspace source tagged with the plugin. The user authenticates and edits them like any other source; uninstalling the plugin removes them.

## Creating a plugin

1. Read skills.md (and sources.md when the plugin needs sources).
2. Create `{workspace}/plugins/{name}/` with `.claude-plugin/plugin.json` and the parts it needs.
3. Call `plugin_validate` with the plugin name. It checks every file and, when the plugin is valid, installs it: its sources become workspace sources and the plugin appears in Settings → Plugins.
4. If sources need authentication, use `source_test` and the auth tools on the created source slugs.
5. After editing an installed plugin, call `plugin_validate` again.

## Customizing an installed plugin

In Settings → Plugins the user can turn a plugin on or off, change its activation keywords and mode, turn single skills, commands or agents off, edit it with the agent, or uninstall it. Customizations are stored outside the plugin folder, so they survive updates.

## Installing plugins and the directory

Settings → Plugins installs a plugin from:

- **A GitHub or Git repository**: a GitHub link (`https://github.com/owner/repo`, or `…/tree/{branch}/{folder}` for a plugin in a subfolder), any clone URL, or a local repository path, with an optional folder. Private repositories use the user's own Git sign-in.
- **An uploaded file**: a `.zip` or `.plugin` file (a zip) with the plugin folder inside.
- **A local folder.**

"Check for updates" compares each plugin with its source (the repository's latest commit, or the folder's files); "Update" reinstalls it and keeps the user's customizations. Uploaded and agent-built plugins have no source to check.

Settings → Directory lists plugins, MCP servers and APIs from registries: the curated registry that ships with the app (works offline), registries the user adds, and registries an organization manages. Adding an MCP server or API creates a workspace source; each session turns it on or off in the composer's Sources menu.

A registry is a JSON file served over https or read from disk:

```json
{
  "name": "Acme internal",
  "entries": [
    { "id": "release-helper", "kind": "plugin", "name": "Release Helper", "description": "…",
      "install": { "type": "git", "url": "https://github.com/acme/plugins.git", "path": "release-helper" } },
    { "id": "acme-docs", "kind": "mcp", "name": "Acme Docs", "description": "…",
      "mcp": { "type": "http", "url": "https://mcp.acme.com/mcp", "authType": "oauth" } },
    { "id": "acme-api", "kind": "api", "name": "Acme API", "description": "…",
      "api": { "baseUrl": "https://api.acme.com", "authType": "bearer" } }
  ]
}
```

An organization manages registries with `managed-catalog.json` (in `/Library/Application Support/Nexgile/` on macOS, `%ProgramData%\Nexgile\` on Windows, `/etc/nexgile/` on Linux, the app's config folder, or the file named by `NEXGILE_MANAGED_CATALOG`): `{ "registries": [{ "id", "name", "url" }], "includeBuiltin": false, "allowCustomRegistries": false }`.

## Plugin marketplaces

Settings → Directory → Marketplaces adds a third-party marketplace from a Git repository in the Claude Code format: a GitHub repository (`owner/repo`, optionally `#branch`), any Git URL, or a local folder. The repository has a `.claude-plugin/marketplace.json`:

```json
{
  "name": "acme-plugins",
  "owner": { "name": "Acme" },
  "metadata": { "description": "…", "pluginRoot": "./plugins" },
  "plugins": [
    { "name": "formatter", "source": "./plugins/formatter", "description": "…" },
    { "name": "reviewer", "source": { "source": "github", "repo": "acme/reviewer", "ref": "v2" } },
    { "name": "linter", "source": { "source": "url", "url": "https://git.acme.com/linter.git" } },
    { "name": "docs", "source": { "source": "git-subdir", "url": "https://github.com/acme/mono.git", "path": "tools/docs" } }
  ]
}
```

- A relative `source` is a folder inside the marketplace; the other sources are separate Git repositories (`sha` or `ref` pins a commit, branch or tag). An entry with `"strict": false` needs no `plugin.json`: the entry's fields become the plugin's manifest. Entries with other sources (npm, pip…) are skipped and listed under the marketplace.
- Git marketplaces are cloned into `{config}/catalog/marketplaces/{id}`; a local folder with a `marketplace.json` is read in place. **Refresh** pulls the latest commit, and so does "Check for updates" for plugins that live in the marketplace (they are compared with the folder they were installed from).
- The marketplace's plugins appear in Browse "from marketplace {name}" and install, update and uninstall like any directory plugin, including the security scan.
- **Remove** deletes the marketplace's local copy. Plugins installed from it stay installed and are marked on the Plugins page; plugins from a separate repository still update from it.
- Curated marketplaces ship with the app (Anthropic's Claude Code plugins marketplace). They are off until turned on, so nothing is downloaded without asking.

An organization manages marketplaces in `managed-catalog.json`: `"marketplaces": [{ "id", "name", "url", "ref" }]` adds marketplaces everyone gets (always on, cannot be removed), `"allowCustomMarketplaces": false` stops users from adding their own, `"includeCuratedMarketplaces": false` hides the curated ones, and `"blockedMarketplaces": ["owner/repo", "owner/*", "https://…", "{id}"]` forbids marketplaces (their plugins leave the catalog).

## Sync with Claude Code

Settings → Plugins → Claude Code keeps the workspace in step with Claude Code on this computer. With **Sync with Claude Code** on, the app watches both sides and copies changes as they happen (and re-checks every minute); **Sync now** runs a pass on demand. The direction is **Both ways**, **Import only** or **Export only**.

| Claude Code (`~/.claude`, or `$CLAUDE_CONFIG_DIR`) | Workspace |
|---|---|
| `skills/{slug}/SKILL.md` | `skills/{slug}/` |
| Installed plugins (`plugins/installed_plugins.json`, user scope), plugins under `skills/{name}/.claude-plugin/`, plugins synced from claude.ai | `plugins/{name}/` (installed through the normal install path, so validation and the install scan apply) |
| `{project}/.claude/skills/{slug}/` (option "Project skills", for each project's working directory) | `{project}/.agents/skills/{slug}/` |
| `mcpServers` in `~/.claude.json` (option "MCP servers", import only) | workspace sources |

- Workspace plugins are exported as skills-directory plugins (`~/.claude/skills/{name}/.claude-plugin/plugin.json`), which Claude Code loads in place as `{name}@skills-dir`. Edits to a plugin imported from a Claude Code marketplace are written back to the folder Claude Code loads it from.
- Imports fill in what Claude Code allows to be missing (a skill's `name` defaults to its folder, its `description` to the first paragraph).
- Conflicts: an item that already exists on both sides with different content when sync starts is listed under Claude Code with **Keep Claude Code version** / **Keep workspace version**. When both copies change between passes, the newer one wins and the other is backed up.
- Deletions: removing an item on one side removes the other copy only when the sync created that copy and nobody changed it since. The user's originals are never deleted; a removed copy is not brought back until the original changes.
- Security scan: skills and plugins coming from Claude Code are scanned like any install (see "Security scan" below). Clean or low-only items sync as usual. Items with other findings are not imported: they are listed under Claude Code as needing a review, with **Install anyway** (imports exactly that content; follows the organization's policy) and **Cancel** (keeps that content out). A later change in Claude Code is scanned again.
- Provenance, settings, the last run and conflicts are stored in `{workspace}/.claude-code-sync/state.json`; replaced or removed copies are backed up in `{workspace}/.claude-code-sync/backups/` (the newest 30 runs are kept).

## Security scan

Every install is scanned on the device before anything is copied into the workspace: plugins from the directory, a repository, an uploaded file or a folder, updates, plugins the agent registers with `plugin_validate`, and standalone skills (a folder, repository or zip whose root has a `SKILL.md` and no plugin manifest; it installs into `{workspace}/skills/{slug}`). The scan does not use the network. It looks for:

- **Prompt injection** in skills, commands, agents and other text: "ignore previous instructions", hiding actions from the user, turning off permission checks, instructions in HTML comments, invisible Unicode (tag characters, bidirectional controls, zero-width characters) and long base64 blobs
- **Exfiltration**: instructions to send secrets or keys somewhere, uploads of credential files or the environment, request-capture services (webhook.site, ngrok, …)
- **Dangerous shell** in commands, hooks and scripts: `curl … | sh`, `rm -rf /` or `~`, reading `~/.ssh`, `~/.aws`, the keychain or other credential files, dumping the environment, reverse shells, miners, persistence (cron, launch agents, shell profiles)
- **MCP servers and sources** that use plain `http` to a remote host, wrap a shell command line, run a program from outside the package, or download code from a URL
- **Files**: native executables and libraries, archives, symlinks that point outside the package, oversized files
- **Permissions**: commands or agents that ask for every tool (`*`); unrestricted shell access (`Bash`) is reported as low

Each finding has a severity. With only low or info findings the install goes straight through. Otherwise nothing is installed: the app shows the findings by severity with **Install anyway** and **Cancel**. Install anyway repeats the install for exactly the content that was reviewed; if the files changed, the new findings are shown again. Critical findings can be locked by the organization with `"security": { "allowOverride": false }` in `managed-catalog.json`: the review then shows the findings without Install anyway.

A plugin the agent registers with findings stays off until the user reviews them in Settings → Plugins ("Review and turn on"); `plugin_validate` lists the findings so the agent can fix mistakes and validate again. The report is kept with the install record and shown in the plugin's details; skill reports are kept in `{workspace}/skills/.security-scans.json`.
