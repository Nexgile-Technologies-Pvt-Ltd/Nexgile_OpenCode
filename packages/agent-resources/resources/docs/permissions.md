# Permissions Configuration Guide

This guide explains how to configure custom permission rules for Explore.

> **Wording (NAM-01):** in the app, **Mode** means the agent's role (Code, Plan, Chat, …; see the composer's Mode picker). How much the agent may do without asking is its **Permissions** level: Explore, Ask to Edit, Guarded or Execute. The composer chip, the `/` menu section and the settings are labelled "Permissions"; Shift+Tab still cycles through the levels.

## Permission levels

| Level | What happens |
|------|--------------|
| **Explore** | Read-only. File edits wait for an approved plan (writes go only to the plans and data folders). A command that is not read-only, a connector change or a read outside the folders asks first, as in Claude Code's plan mode; in a session nobody is watching (automations, task runs) it is blocked instead. |
| **Ask to Edit** | Prompts before every edit, command or mutation that is not read-only. |
| **Guarded** (default for new sessions) | Runs automatically, but screens each action that is not read-only first. Built-in rules flag actions that are hard to undo (deleting files, `git reset --hard`, `git push --force`, `DROP TABLE`, an MCP `delete_*` tool), that reach other people or services (`git push`, `npm publish`, `curl -X POST`, `ssh`, deploy CLIs, an MCP `send_*` tool) or that change the machine outside the project (`sudo`, global installs, shell profiles, writes outside the working folder). A flagged action asks first; in an unattended session (automations, task runs) it is blocked. When the AI decision model's "AI screening in Guarded" feature is on (Settings → AI), the model also checks the actions the rules let through. |
| **Execute** | Runs everything without prompts. |

### Always ask: permanent deletion and protected paths

Two kinds of action need an explicit **Allow** every time, at every permission level (Explore blocks them, since it never prompts):

- **Permanent deletion of files**: `rm`, `rmdir`, `unlink`, `shred`, `find -delete`, `git clean`, `git rm`, `rsync --delete`, Windows `del` / `rd` / `Remove-Item`, `rimraf`, inline code such as `python -c "shutil.rmtree(...)"`, and MCP tools that delete files or folders (`delete_file`, `remove_directory`, ...). Every command in a line counts, so `true && rm -rf x` and `sh -c 'rm x'` ask too.
- **Writes to protected paths**: any `.git` folder; agent configuration (`.nexgile/agents`, `.claude/agents`, `.claude/settings.json`, `.mcp.json`, the app's `config.json`, `agents/` and `permissions/` folders, a workspace's own `config.json` (it sets the permission mode new chats start in), a workspace's or source's `permissions.json`); hook configuration (`.nexgile/hooks`, `.claude/hooks`, the app's `hooks/` folder, a workspace's `automations.json`). Reading these paths is not affected.

These prompts never offer "Always Allow", and earlier "Always Allow" answers do not skip them.

### Mode switches and sub-tasks

As in the Coding Agent, the agent asks before it switches the chat to another mode (`switch_mode`) and before it starts sub-tasks (`new_task`, `new_parallel_tasks`), in Explore, Ask to Edit and Guarded. **Allow** approves that one call; **Always Allow** approves every later one of the same kind in the session. Execute never asks. Two settings in **Settings → Permissions → Mode switches and sub-tasks** approve them in every level, app-wide: **Always allow mode switch** and **Always allow sub-tasks** (the Coding Agent's "Mode" and "Subtasks" auto-approve settings). Both are off by default. A project thread in Guarded keeps its own approvals and delegates without asking.

Change the default permission level and the SHIFT+TAB cycle in Workspace settings. Existing workspaces whose default was Explore or Ask to Edit switched to Guarded once, when Guarded became the default; pick another level there to change it back.

## Permission rules: deny, ask, allow

Rules say, per tool and per connector, what happens regardless of the permission level. Each rule has a **capability**, a **match** and an **effect**, in the `rules` list of a `permissions.json` (app `default.json`, workspace, or source):

```json
{
  "preset": "balanced",
  "rules": [
    { "capability": "shell", "match": "git push *", "effect": "ask" },
    { "capability": "shell", "match": "npm publish *", "effect": "deny", "comment": "Publishing is done by CI" },
    { "capability": "file_write", "match": "migrations/**", "effect": "ask" },
    { "capability": "mcp", "source": "linear", "match": "delete_*", "effect": "deny" },
    { "capability": "api", "source": "stripe", "match": "POST /v1/refunds*", "effect": "ask" },
    { "capability": "tool", "match": "WebFetch", "effect": "deny" }
  ]
}
```

| Capability | Matches |
|------------|---------|
| `shell` | Each command of a shell line, as written (`git push origin main`). Deny and ask rules also see through `sudo`, `env`, `timeout` and `sh -c '...'`. |
| `file_write` | The path a Write / Edit / MultiEdit / NotebookEdit call writes, relative to the working folder (`src/**`, `*.env`) or absolute (`/etc/**`, `~/.ssh/**`). |
| `mcp` | A connector tool's name (`delete_issue`), or its full name (`mcp__linear__delete_issue`). `source` limits it to one connector. |
| `api` | An API connector call as `METHOD /path` (`DELETE /v1/customers/*`). |
| `tool` | Any tool by name (`WebFetch`, `mcp__github__*`). |

**Match syntax:** a glob (`*` any characters, `?` one character, `\*` a literal star; a trailing ` *` also matches nothing, so `git push *` matches `git push`), a regular expression with a `re:` prefix (`re:^npm (publish|unpublish)\b`), or a risk class judged by the Guarded screen: `@irreversible`, `@external`, `@outside_workspace`, `@risky` (any of the three).

| Effect | What happens |
|--------|--------------|
| `deny` | Blocked at every permission level, including Execute. The agent is told which rule blocked it. |
| `ask` | Asks every time, in Explore, Ask, Guarded and Execute. "Always Allow" is not offered and earlier ones do not apply. Explore blocks it only in a session nobody is watching. |
| `allow` | Runs without a prompt in Ask to Edit and without Guarded screening. In Explore it lets a connector (`mcp`/`api`) tool run, like `allowedMcpPatterns`; other shell commands still ask in Explore, and file edits still wait for an approved plan. |

**Precedence:** deny beats ask beats allow. Your own rules (app, workspace and active sources together) are checked first; the preset's only when none of yours match, so an explicit `allow` for `git push origin *` overrides a preset that asks before `git push`. For a line with several commands (`npm test && git push`), deny and ask apply when any command matches, allow only when every command does. The always-ask class above (deletion, protected paths) still asks even when an allow rule matches.

Rules in a source's `permissions.json` that are `mcp` or `api` rules are scoped to that source automatically, like `allowedMcpPatterns`.

### Presets

`"preset"` (workspace or app default) adds a built-in rule set after your own rules. Pick it in **Settings → Permissions → Preset**.

| Preset | Rules |
|--------|-------|
| `strict` | Never force-push (`git push --force` / `-f` is denied). Asks before anything `@risky` (irreversible, external or outside the project) for shell, connector tools and API calls, and before file writes outside the project, at every permission level. |
| `balanced` | Asks before `@irreversible` and `@external` actions (shell, connector tools, API calls), even in Execute. |
| `trusted` | Allows shell commands, file writes inside the project and connector tools without asking (in Ask to Edit and Guarded too); still asks before `@irreversible` actions. |

### Per-tool connector permissions

**Settings → Permissions → Connector Tools** lists every tool of each MCP connector with **Always allow**, **Needs approval** or **Blocked** (or **Follow permissions**, where the permission level decides). A choice is saved as an `mcp` rule in that connector's `permissions.json`, for example `{ "capability": "mcp", "match": "create_issue", "effect": "ask" }`. When another rule or the preset decides a tool, the list says which.

### "Always Deny"

Permission prompts for commands, file writes and connector tools offer **Always Deny** next to **Deny**. It denies the call and saves a deny rule to the workspace `permissions.json`, so later attempts are blocked at every permission level:

| Prompt | Saved rule |
|--------|------------|
| Shell | The command and, for CLIs with subcommands, the subcommand: `git push *`, `npm publish *`, `rm *` |
| File write | That file: `{ "capability": "file_write", "match": "src/config.ts" }` |
| MCP tool | That tool of that connector |
| API call | That method and path |

Remove the rule from `permissions.json` (or the Permissions settings) to undo it.

### blockedTools

`blockedTools` entries are deny rules: a tool name blocks that tool at every permission level. In a source's `permissions.json`, a bare name (`create_issue`) is that connector's tool.

## Trusted folders

A folder you open is **untrusted** until you trust it. In an untrusted folder:

- shell commands that change something ask first at every permission level, including Guarded and Execute (read-only commands such as `ls` or `git status` still run);
- project skills (`.agents/skills`), project context files (`AGENTS.md`, `CLAUDE.md`) and the project's `.nexgile/` steering, hooks and agents are not loaded;
- the chat shows a banner with **Trust folder**.

Trust a folder from the banner, or under **Settings → Permissions → Trusted folders** (add or remove). The list is saved in `trusted-folders.json` in the config folder (`~/.nexgile-opencode`). The agent can never edit that file; changing it always asks.

## Folder confinement

The agent works in the folders connected to the session: its working directory, the trusted folders, the workspace and config folders, and the system temp folder. At every permission level:

- **Writes** outside them (file tools, shell redirects, and path arguments of commands that change something) ask first. `allowedWritePaths` widens this.
- **Reads** outside them ask first when the path is inside your home folder (for example `~/Documents`). System folders such as `/usr` and `/etc` stay readable, and so does `~/.agents/skills`.

Explore asks too, and blocks these calls only in a session nobody is watching. **Always Allow** on the prompt covers that folder for the rest of the session; an allow rule in `permissions.json` covers it for good.

## Overview

Explore is a read-only permission level that blocks potentially destructive operations.
Custom permission rules let you allow specific operations that would otherwise be blocked.

Permission files are located at:
- Workspace: `{workspace folder}/permissions.json`
- Source: `{workspace folder}/sources/{source}/permissions.json`

`{workspace folder}` is the part of `plansFolderPath` in `<session_state>` before `/sessions/`: `~/.nexgile-opencode/workspaces/<name>/.nexgile` for a workspace the app made (see [Workspaces](./workspaces.md#folder-layout)).

## Auto-Scoping for Source Permissions

**Important:** MCP patterns in a source's `permissions.json` are automatically scoped to that source.

When you write:
```json
{ "pattern": "list", "comment": "Allow list operations" }
```

The system converts it to `mcp__<sourceSlug>__.*list` internally. This means:
- Simple patterns like `list` only affect tools from that source
- No risk of accidentally allowing `list` tools from other sources
- Workspace-level patterns still apply globally (for intentional cross-source rules)

## permissions.json Schema

```json
{
  "allowedMcpPatterns": [
    { "pattern": "list", "comment": "Allow list operations" },
    { "pattern": "get", "comment": "Allow get operations" },
    { "pattern": "search", "comment": "Allow search operations" }
  ],
  "allowedApiEndpoints": [
    { "method": "GET", "path": ".*", "comment": "All GET requests" },
    { "method": "POST", "path": "^/search", "comment": "Search POST" }
  ],
  "allowedBashPatterns": [
    { "pattern": "^ls\\s", "comment": "Allow ls commands" }
  ],
  "blockedTools": [
    "dangerous_tool"
  ],
  "allowedWritePaths": [
    "/tmp/**",
    "~/.nexgile-opencode/**"
  ],
  "blockedCommandHints": [
    {
      "command": "printf",
      "reason": "printf is not in the default Explore-mode allowlist.",
      "context": "Explore mode keeps a narrow read-only command set.",
      "tryInstead": [
        "Use echo for simple output",
        "Switch to Ask mode for this command"
      ],
      "example": "echo '--- separator ---'"
    },
    {
      "command": "sed",
      "reason": "Only print-only sed is allowed by default.",
      "whenNotMatching": "^sed\\s+-n\\b"
    }
  ]
}
```

## Rule Types

### allowedMcpPatterns

Regex patterns for MCP tool names to allow in Explore.

For **source-level** permissions.json, use simple patterns (auto-scoped):
```json
{
  "allowedMcpPatterns": [
    { "pattern": "list", "comment": "All list operations for this source" },
    { "pattern": "get", "comment": "All get operations for this source" },
    { "pattern": "search", "comment": "All search operations for this source" }
  ]
}
```

For **workspace-level** permissions.json (global rules), use full patterns:
```json
{
  "allowedMcpPatterns": [
    { "pattern": "^mcp__.*__list", "comment": "List operations across all sources" }
  ]
}
```

In the app-level `default.json`, plain lowercase words (`get`, `list`, `search`, ...) are **read verbs**, not regexes: a tool counts as read-only when a word of its own name (the part after `mcp__<source>__`) is one of them and no word is a write verb (`create`, `update`, `delete`, `send`, `run`, `mark`, ...). So `get_issue` and `slack_get_channel_history` are allowed, while `delete_account` (contains "count"), `send_thread_reply` (contains "read") and `get_or_create_issue` are not. `status`, `info`, `count` and `exists` count only as the first word. Entries with regex syntax keep regex semantics.

### allowedApiEndpoints

Fine-grained rules for API source requests.

```json
{
  "allowedApiEndpoints": [
    { "method": "GET", "path": ".*", "comment": "All GET requests" },
    { "method": "POST", "path": "^/search", "comment": "Search POST" },
    { "method": "POST", "path": "^/v1/query$", "comment": "Query endpoint" }
  ]
}
```

### allowedBashPatterns

Regex patterns for bash commands to allow.

```json
{
  "allowedBashPatterns": [
    { "pattern": "^ls\\s", "comment": "ls commands" },
    { "pattern": "^git\\s+status", "comment": "git status" },
    { "pattern": "^pwd$", "comment": "pwd command" }
  ]
}
```

### blockedTools

Tools to block at every permission level (each entry is a `deny` rule; see "Permission rules" above).

```json
{
  "blockedTools": ["risky_tool_name"]
}
```

### allowedWritePaths

Glob patterns for directories where writes are allowed. Applies in **Explore** and **Ask to Edit**: writes to a matching path run without a prompt, writes elsewhere are blocked in Explore and prompt in Ask to Edit. Use it to let automations run in Ask to Edit instead of Execute.

```json
{
  "allowedWritePaths": [
    "/tmp/**",
    "~/.nexgile-opencode/**",
    "/path/to/project/output/**"
  ]
}
```

### blockedCommandHints

Command-specific guidance shown when a Bash command is not on Explore's read-only list (it then asks first, or is blocked in a session nobody is watching).
This provides deterministic explanations for known commands instead of relying only on closest-pattern heuristics.

```json
{
  "blockedCommandHints": [
    {
      "command": "printf",
      "reason": "printf is not in the default Explore-mode allowlist.",
      "context": "Explore mode keeps a narrow read-only command set.",
      "tryInstead": [
        "Use echo for simple output",
        "Switch to Ask mode for this command"
      ],
      "example": "echo '--- separator ---'"
    },
    {
      "command": "sed",
      "reason": "Only print-only sed is allowed by default.",
      "whenNotMatching": "^sed\\s+-n\\b"
    }
  ]
}
```

Fields:
- `command` (required): Base command name (e.g. `printf`, `sed`)
- `reason` (required): Primary explanation shown to the user
- `context` (optional): Additional policy/risk context
- `tryInstead` (optional): Suggested alternatives
- `example` (optional): Example command
- `whenNotMatching` (optional): Regex condition; hint applies only when command does **not** match this pattern

## Default Behavior in Explore

**Blocked by default:**
- Bash commands (except read-only commands listed below), and Monitor running such a command
- Write, Edit, MultiEdit tools
- MCP tools with write semantics (create, update, delete)
- API POST/PUT/DELETE requests
- Subagents with `isolation` (a git worktree or a cloud environment)
- Every tool not allowed below, including ones Claude Code adds in new releases (e.g. `EnterWorktree`, `CronCreate`), `SendMessage` (it can reach other Claude sessions on the machine) and `Workflow`

**Allowed by default:**
- Read, Glob, Grep, LSP (and Pi's Find, Ls)
- WebFetch, WebSearch
- Subagents (`Agent`/`Task`); their own tool calls get the same checks
- ToolSearch and MCP resource reads
- Task tracking: TodoWrite, TaskCreate/TaskGet/TaskList/TaskUpdate, ListAgents, TaskStop
- Browser tools (`browser_*` and `mcp__session__browser_*`)
- MCP tools with read semantics (list, get, search)
- Plans folder writes (session plans only)

### Read-Only Bash Commands

These commands are allowed in Explore without custom configuration:

| Category | Commands |
|----------|----------|
| **File exploration** | `ls`, `tree`, `cat`, `head`, `tail`, `nl`, `file`, `stat`, `wc`, `du`, `df` |
| **Search** | `find`, `grep`, `rg`, `ag`, `fd`, `locate`, `which` |
| **Git (read-only)** | `git status`, `git log`, `git diff`, `git show`, `git branch`, `git blame`, `git reflog` |
| **GitHub CLI** | `gh pr view/list`, `gh issue view/list`, `gh repo view` |
| **Package managers** | `npm ls/list/outdated`, `yarn list`, `pip list`, `cargo tree` |
| **Quality checks (read-only)** | `bun run typecheck`, `bun run typecheck:all`, `bunx tsc --noEmit`, `tsc --noEmit`, `npm run typecheck`, `yarn typecheck`, `pnpm typecheck` |
| **Browser helper** | `bun run browser-tool --help`, `bun run browser-tool list`, `bun run browser-tool template ...`, `bun run browser-tool parse-url <url>` |
| **System info** | `pwd`, `whoami`, `env`, `ps`, `uname`, `hostname`, `date`, `echo` |
| **Text processing** | `awk`/`gawk`/`mawk`/`nawk` (safe forms), `jq`, `yq`, `sort`, `uniq`, `cut`, `column` |
| **Network diagnostics** | `ping`, `dig`, `nslookup`, `netstat` |
| **Version checks** | `node --version`, `python --version`, etc. |

Notes:
- `echo` is allowed for literal output formatting (e.g. `echo ---`), but redirects and command substitution are still blocked.
- `awk` family commands are allowed for read-only text processing, but dangerous execution primitives (for example `system(...)`, command-pipe `getline`, or `print | "cmd"`) are blocked.
- `sed -n` is allowed only with print-style scripts: `-i`/`--in-place`, `-f`, the `w`/`W`/`e` commands and the `s///w`/`s///e` flags are blocked.
- `sort` is blocked with `-o`/`--output` and `--compress-program`.
- `gh api` is allowed only for GET: `-X`/`--method` with any other method is blocked, and so are `-f`/`-F`/`--field`/`--raw-field`/`--input` without `--method GET` (they switch the request to POST). `gh api graphql` is allowed unless the query is a `mutation` or cannot be inspected.

These argument checks run in code, so they apply even to an older `default.json` that still has the broader patterns.

### Compound Commands

Compound commands using `&&`, `||`, and `|` are **allowed** when all parts are safe:

| Construct | Example | Behavior |
|-----------|---------|----------|
| **Logical AND** | `git status && git log` | ✅ Allowed if both commands are safe |
| **Logical OR** | `git status \|\| echo "failed"` | ✅ Allowed if both commands are safe |
| **Pipes** | `git log \| head` | ✅ Allowed if all commands are safe |

Each command is validated independently. If any command is not in the allowlist, the entire compound command asks first (blocked in a session nobody is watching).

### Blocked Shell Constructs

These constructs always make a command ask first in Explore (blocked in a session nobody is watching), even if the base command is allowed:

| Construct | Examples | Why Blocked |
|-----------|----------|-------------|
| **Background execution** | `&` | Runs asynchronously, could hide activity |
| **Redirects** | `>`, `>>` | Could overwrite files |
| **Command substitution** | `$()`, backticks, `<()`, `>()` | Execute embedded commands |
| **Control characters** | newlines, carriage returns | Act as command separators |

Example: `git status > file.txt` asks first because `>` could overwrite files.

## Ask to Edit: "Always Allow"

"Always Allow" remembers, for the rest of the session, exactly the key the permission check computed for that prompt:

| Prompt | Remembered |
|--------|------------|
| Bash: CLIs with subcommands | The words before the first flag, up to three: `git commit`, `npm install lodash`, `aws s3 ls` (not `aws s3 rb`), `gh pr merge 12` |
| Bash: single-purpose commands | The name: `mkdir`, `touch`, `open` |
| Bash: everything else | The exact command, since flags or arguments decide what it does (`tar -tf` vs `tar -xf`, `psql -c "<SQL>"`). This includes interpreters and runners (`python script.py`, `npm run build`, `docker run ...`, `npx ...`) |
| curl / wget | Every host the call contacts |
| File write | The folder the file is written into |
| MCP / API mutation | The tool / the method and path |

Nothing is remembered for dangerous commands (`rm`, `sudo`, `git push`, `git reset`, `git stash`, `kubectl delete`, `terraform apply`, `npm publish`, ...), for a destructive verb among a CLI's leading words (`aws s3 rm`, `gh repo delete`, `docker volume rm`), for chains, pipes, redirects or substitutions, for wrappers that run another command (`env`, `xargs`, `pkexec`, ...), when a flag comes before the subcommand (`git -C dir push`), or for `gh api` (its method is a flag). A remembered key never auto-allows a chained command: approving `git commit` does not approve `git commit -m x && rm -rf ~`.

Sessions created with `spawn_session` can be stricter than the session that spawned them, never looser: a requested permission level above the parent's is lowered to it.

## Cascading Rules

Rules cascade from workspace → source → agent:
1. Workspace rules apply globally
2. Source rules extend workspace rules for that source
3. Agent rules extend both for that agent's session

The Explore lists (`allowed*`) are additive: they can only allow more operations. To restrict, use `rules` with `ask` or `deny`, or `blockedTools`.

## Best Practices

1. **Be specific with patterns** - Use anchors (^, $) to avoid over-matching
2. **Add comments** - Explain why each rule exists
3. **Test patterns** - Verify regex matches expected tool names
4. **Minimal permissions** - Only allow what's needed

## Examples

### Read-only Linear access:
```json
{
  "allowedMcpPatterns": [
    { "pattern": "^mcp__linear__(list|get|search)", "comment": "Read operations" }
  ]
}
```

### Search-only API:
```json
{
  "allowedApiEndpoints": [
    { "method": "GET", "path": ".*" },
    { "method": "POST", "path": "^/search" }
  ]
}
```

### Safe git commands:
```json
{
  "allowedBashPatterns": [
    { "pattern": "^git\\s+(status|log|diff|branch)", "comment": "Read-only git" }
  ]
}
```

## Planning in Explore

In Explore, you can create implementation plans that the user can accept to transition to execution.

### When to Create Plans

Create a plan when:
- The task has multiple complex steps
- You want user approval before making changes
- You've gathered enough context and are ready to implement

### Creating a Plan

1. Write your plan to a markdown file in the session's plans folder
2. Call `SubmitPlan` with the file path
3. The user sees a formatted plan with an "Accept Plan" button
4. Clicking "Accept Plan" leaves Explore and begins implementation

### Plan Format

```markdown
# Plan Title

## Summary
Brief description of what this plan accomplishes.

## Steps
1. **Step description** - Details and approach
2. **Another step** - More details
3. ...
```

### Explore → Implementation Workflow

The recommended workflow:
1. **Explore** - Read files, search code, understand the codebase
2. **Plan** - Write a structured plan to the plans folder
3. **Submit** - Call `SubmitPlan` to present to user
4. **Accept** - User clicks "Accept Plan" to leave Explore
5. **Execute** - Implement the plan with full permissions

This provides a smooth transition from exploration to implementation with user oversight.
