# Permissions Configuration Guide

This guide explains the permission levels and how to configure custom permission rules.

> **Wording:** in the app, **Mode** means the agent's role (Code, Plan, Chat, …; see the composer's Mode picker). How much the agent may do without asking is its **Permissions** level: Manual, Edit automatically, Plan, Auto or Bypass permissions. The composer chip, the `/` menu section and the settings are labelled "Permissions"; Shift+Tab cycles through the levels.

## Permission levels

| Level | Stored as | What happens |
|------|------|--------------|
| **Manual** | `ask` | Reads and read-only commands in the chat's folders run. Edits, other commands, web fetches and searches, and connector changes ask first. |
| **Edit automatically** | `accept-edits` | As Manual, and file edits and the file commands `mkdir`, `touch`, `mv`, `cp` and `sed` inside the chat's folders run without asking. |
| **Plan** | `safe` | Read-only: the agent explores and proposes a plan. File edits wait for an approved plan (writes go only to the plans and data folders). A command that is not read-only, a connector change or a read outside the folders asks first; in a session nobody is watching (automations, task runs) it is blocked instead. |
| **Auto** (default for new chats) | `guarded` | Reads and edits inside the chat's folders run. Every other action is checked by a reviewer model first, which blocks what it judges unsafe or outside your request, and the agent is told why. After 3 blocks in a row or 20 in a chat, Auto goes back to asking until you approve an action. With no answer from the reviewer the action asks; in a session nobody is watching it is refused. |
| **Bypass permissions** | `allow-all` | Everything runs without asking, except permanently deleting files, which always asks. |

The names in the second column are what configuration files, automations and `spawn_session` use. An organisation can forbid Bypass permissions (`allowBypassPermissions` in the [managed settings](./managed-settings.md), or its AI policies in the web app): the level is then not offered, and a chat, a project, an automation or a task that asks for it runs with Auto. Earlier versions of the app called the levels Ask to Edit (`ask`), Explore (`safe`), Guarded (`guarded`) and Execute (`allow-all`); chats and files from then load unchanged.

The reviewer of Auto is set under **Settings → Permissions → Auto mode**: its connection and model, and notes on the hosts and repositories you trust. It sees your messages and the agent's tool calls, never what a tool returned. In a cloud workspace, which is nobody's computer, it also lets the agent install the language that the project needs (Java, Go, Rust, .NET, PHP, Ruby) from its makers or from conda-forge. A line that downloads a program and runs it at once (`curl … | sh`) always asks you. In a project's thread, every push but that of its own branch and every command that loses Git history ask you too, whatever the reviewer thinks. Where such words only stand in a text (the description of a pull request, a line for a guide, a search), the agent is told to say it another way first.

### Always ask: permanent deletion and protected paths

Two kinds of action are never remembered:

- **Permanent deletion of files** asks every time, at every permission level: `rm`, `rmdir`, `unlink`, `shred`, `find -delete`, `git clean`, `git rm`, `rsync --delete`, Windows `del` / `rd` / `Remove-Item`, `rimraf`, inline code such as `python -c "shutil.rmtree(...)"`, and MCP tools that delete files or folders (`delete_file`, `remove_directory`, ...). Every command in a line counts, so `true && rm -rf x` and `sh -c 'rm x'` ask too. A project's thread does not ask for what it made itself: files in its own worktree that Git does not track, its own files in the temporary folder, and, in a cloud workspace, what it installed in the folders for languages and tools (`~/.local`, `~/go`, `~/.cargo` and so on).
- **Writes to protected paths** ask every time in Manual, Edit automatically and Plan; in Auto the reviewer decides them, and Bypass permissions does not ask. Protected are: any `.git` folder; agent configuration (`.nexgile/agents`, `.claude/agents`, `.claude/settings.json`, `.mcp.json`, the app's `config.json`, `agents/` and `permissions/` folders, a workspace's own `config.json` (it sets the permission mode new chats start in), a workspace's or source's `permissions.json`); hook configuration (`.nexgile/hooks`, `.claude/hooks`, the app's `hooks/` folder, a workspace's `automations.json`); what a person allowed a page (a workspace's `artifacts/<page>/page.json`: change a page with `update_page`); and, on a computer where the app starts them without a sandbox, the scripts of scheduled tasks and pages, the code beside them, and what their program reads first (`bunfig.toml`, `package.json`, `.env`, `node_modules` and the like). Reading these paths is not affected.

These prompts offer only **Yes** and **No**, and an earlier "don't ask again" does not skip them. In a session nobody is watching, Plan blocks both kinds.

### Mode switches and sub-tasks

As in the Coding Agent, the agent asks before it switches the chat to another mode (`switch_mode`) and before it starts sub-tasks (`new_task`, `new_parallel_tasks`), at every level but Bypass permissions, which never asks. **Yes** approves that one call; **Yes, and don't ask again this session** approves every later one of the same kind in the session. Two settings in **Settings → Permissions → Mode switches and sub-tasks** approve them in every level, app-wide: **Always allow mode switch** and **Always allow sub-tasks** (the Coding Agent's "Mode" and "Subtasks" auto-approve settings). Both are off by default. A project thread in Auto keeps its own approvals and delegates without asking.

Change the default permission level and the Shift+Tab cycle under **Settings → Permissions**.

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
| `api` | An API connector call as `METHOD /path` (`DELETE /v1/customers/*`). A rule that denies or asks holds for every spelling of the path that a server reads alike: with a query, a slash at the end, other capitals or percent signs. A rule that allows holds for the path as written. |
| `tool` | Any tool by name (`WebFetch`, `mcp__github__*`). |

**Match syntax:** a glob (`*` any characters, `?` one character, `\*` a literal star; a trailing ` *` also matches nothing, so `git push *` matches `git push`), a regular expression with a `re:` prefix (`re:^npm (publish|unpublish)\b`), or a risk class judged by the app's built-in rules: `@irreversible`, `@external`, `@outside_workspace`, `@risky` (any of the three).

| Effect | What happens |
|--------|--------------|
| `deny` | Blocked at every permission level, including Bypass permissions. The agent is told which rule blocked it. |
| `ask` | Asks every time, at every permission level. "Don't ask again" is not offered and earlier ones do not apply. Plan blocks it in a session nobody is watching. |
| `allow` | Runs without a prompt in Manual and Edit automatically, and without the reviewer in Auto (a shell rule broad enough to run anything, such as `*` or `python *`, is still reviewed there). In Plan it lets a connector (`mcp`/`api`) tool run, like `allowedMcpPatterns`; other shell commands still ask in Plan, and file edits still wait for an approved plan. |

**Precedence:** deny beats ask beats allow. Your own rules (app, workspace and active sources together) are checked first; the preset's only when none of yours match, so an explicit `allow` for `git push origin *` overrides a preset that asks before `git push`. For a line with several commands (`npm test && git push`), deny and ask apply when any command matches, allow only when every command does. The always-ask class above (deletion, protected paths) still asks even when an allow rule matches.

Rules in a source's `permissions.json` that are `mcp` or `api` rules are scoped to that source automatically, like `allowedMcpPatterns`.

### Presets

`"preset"` (workspace or app default) adds a built-in rule set after your own rules. Pick it in **Settings → Permissions → Preset**.

| Preset | Rules |
|--------|-------|
| `strict` | Never force-push (`git push --force` / `-f` is denied). Asks before anything `@risky` (irreversible, external or outside the project) for shell, connector tools and API calls, and before file writes outside the project, at every permission level. |
| `balanced` | Asks before `@irreversible` and `@external` actions (shell, connector tools, API calls), even in Bypass permissions. |
| `trusted` | Allows shell commands, file writes inside the project and connector tools without asking (in Manual, Edit automatically and Auto too); still asks before `@irreversible` actions. |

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

### When the file cannot be read

A `permissions.json` that is cut off, is no JSON, or has a rule in it that is none (`"effect": "never"`) may have denied something that nobody knows of any more. Until it is repaired, every command, file write, connector call and web fetch is asked first, at every permission level; for the file of a source, every call of that source. The rules in it that can still be read go on as they are: what they deny stays denied. A `deny` or `ask` rule whose regex (`re:`) has a mistake asks for everything of its `capability`. Nothing is saved into such a file, and it counts again as soon as it is whole.

### blockedTools

`blockedTools` entries are deny rules: a tool name blocks that tool at every permission level. In a source's `permissions.json`, a bare name (`create_issue`) is that connector's tool.

## Trusted folders

A folder you open is **untrusted** until you trust it. In an untrusted folder:

- shell commands that change something ask first at every permission level, including Auto and Bypass permissions (read-only commands such as `ls` or `git status` still run);
- project skills (`.agents/skills`), project context files (`AGENTS.md`, `CLAUDE.md`) and the project's `.nexgile/` steering, hooks and agents are not loaded;
- the chat shows a banner with **Trust folder**.

Trust a folder from the banner, or under **Settings → Permissions → Trusted folders** (add or remove). The list is saved in `trusted-folders.json` in the config folder (`~/.nexgile-opencode`). The agent can never edit that file; changing it always asks.

## Folder confinement

The agent works in the folders connected to the session: its working directory, the trusted folders, the workspace and config folders, and the system temp folder. At every permission level:

- **Writes** outside them (file tools, shell redirects, and path arguments of commands that change something) ask first. `allowedWritePaths` widens this.
- **Reads** outside them ask first when the path is inside your home folder (for example `~/Documents`), and when a command goes down into it from a folder above, as `grep -r password /` and `find /home -name '*.pem'` do. System folders such as `/usr` and `/etc` stay readable, and so does `~/.agents/skills`.

Plan asks too, and blocks these calls only in a session nobody is watching. **Yes, and don't ask again this session** on the prompt covers that folder for the rest of the session; an allow rule in `permissions.json` covers it for good.

**Scripts the agent writes for a table or a quick check** (`transform_data`, `script_sandbox`) run without a question at every permission level, because they run in a sandbox: they see the files they were given, the session's data folder and the system's programs, write only in the data folder, and have no network. On Linux this needs bubblewrap. On a computer without a sandbox for them (Windows, Linux without bubblewrap), `transform_data` counts as the shell command that it is and asks like one, and `script_sandbox` does not run.

## Overview

Plan is a read-only permission level that holds back operations that change something.
Custom permission rules let you allow specific operations that would otherwise ask or be blocked.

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

This means:
- A plain word such as `list` is a whole word of the tool's own name (the part after `mcp__<source>__`): `list_items` and `listItems`, not `delete_list` or `enlist_member`. A second word that changes something has to be named too (`update` does not allow `update_and_send`).
- `list_*` are the tools whose name begins with `list_`. Anything else is a regular expression for the tool's own name; `^` is the beginning of that name.
- It only affects tools from that source, and `allowedApiEndpoints` only the API of that source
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
      "reason": "printf is not in the default allowlist of Plan.",
      "context": "Plan keeps a narrow read-only command set.",
      "tryInstead": [
        "Use echo for simple output",
        "Switch to Manual for this command"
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

Regex patterns for MCP tool names to allow in Plan.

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

Such a tool still asks when its arguments tell it to change something: a statement that is not a read (`query` with `drop table a`), a GraphQL mutation, or a `method` such as `DELETE`. It also asks when its server itself says that it changes something (`readOnlyHint: false` or `destructiveHint: true` in its annotations); a server that says that a tool only reads is not believed. A `select` can call a function that changes something, which nobody can see in the statement: give a source for reading an account that only reads.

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

In a source's file they are about the API of that source only. A path is written as it is meant: a call whose path holds `..` or `.` between its slashes, a backslash or a line break is not sent, so an endpoint that is allowed never leads to another one.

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

Glob patterns for directories where writes are allowed. Applies in **Plan** and **Manual**: writes to a matching path run without a prompt, writes elsewhere are blocked in Plan and prompt in Manual. Use it to let automations run in Manual instead of Bypass permissions.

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

Command-specific guidance shown when a Bash command is not on Plan's read-only list (it then asks first, or is blocked in a session nobody is watching).
This provides deterministic explanations for known commands instead of relying only on closest-pattern heuristics.

```json
{
  "blockedCommandHints": [
    {
      "command": "printf",
      "reason": "printf is not in the default allowlist of Plan.",
      "context": "Plan keeps a narrow read-only command set.",
      "tryInstead": [
        "Use echo for simple output",
        "Switch to Manual for this command"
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

## Default Behavior in Plan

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

These commands are allowed in Plan without custom configuration:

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

These constructs always make a command ask first in Plan (blocked in a session nobody is watching), even if the base command is allowed:

| Construct | Examples | Why Blocked |
|-----------|----------|-------------|
| **Background execution** | `&` | Runs asynchronously, could hide activity |
| **Redirects** | `>`, `>>` | Could overwrite files |
| **Command substitution** | `$()`, backticks, `<()`, `>()` | Run embedded commands |
| **Control characters** | newlines, carriage returns | Act as command separators |

Example: `git status > file.txt` asks first because `>` could overwrite files.

## "Yes, and don't ask again"

What a prompt offers besides **Yes** and **No** goes by what it asks about:

- **Yes, and don't ask again for: `<rule>`** saves an allow rule in this workspace's `permissions.json`, so it holds for later chats too: a command's first words (`npm test *`), a web fetch's domain, or a connector's tool. The saved rules stand under **Settings → Permissions**, where they can be removed.
- **Yes, and don't ask again this session** remembers the answer for this chat only, where no such rule can be saved.
- **Yes, allow all edits during this session** (a file edit in Manual) switches the chat to Edit automatically.
- **Yes, and switch to auto mode** (a command in Manual or Edit automatically) switches the chat to Auto.

What is remembered is exactly the key the permission check computed for that prompt:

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

The Plan lists (`allowed*`) are additive: they can only allow more operations. To restrict, use `rules` with `ask` or `deny`, or `blockedTools`.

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

## Planning in Plan

In Plan, you can create implementation plans that the user can accept to transition to execution.

### When to Create Plans

Create a plan when:
- The task has multiple complex steps
- You want user approval before making changes
- You've gathered enough context and are ready to implement

### Creating a Plan

1. Write your plan to a markdown file in the session's plans folder
2. Call `SubmitPlan` with the file path
3. The user sees a formatted plan with an "Accept Plan" button
4. Clicking "Accept Plan" leaves Plan and begins implementation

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

### From Plan to Implementation

The recommended workflow:
1. **Look around** - Read files, search code, understand the codebase
2. **Plan** - Write a structured plan to the plans folder
3. **Submit** - Call `SubmitPlan` to present to user
4. **Accept** - User clicks "Accept Plan" to leave Plan
5. **Implement** - Carry out the plan at the level the user chose

This provides a smooth transition from exploration to implementation with user oversight.
