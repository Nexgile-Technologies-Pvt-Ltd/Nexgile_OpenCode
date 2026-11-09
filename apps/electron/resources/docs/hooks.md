# Hooks Guide

Hooks run a shell command, or ask the agent, when something happens: a prompt is
submitted, a tool is about to run, a file is saved, the agent stops, and so on.
They are JSON files, one hook per file (like Kiro's `.kiro/hooks/<id>.json`), and
are listed in the app under **Customize → Hooks**.

## Where hook files live

| Scope | Location | Applies to |
|-------|----------|------------|
| Project (shown as "Workspace") | `<project root>/.nexgile/hooks/<id>.json` | Sessions working in that project |
| Global | `~/.nexgile/hooks/<id>.json` | Every workspace |

The **project root** is the session's working directory; without one, the
workspace's default working directory; without that, the workspace folder.

A custom agent can carry hooks too, in its `hooks` field: they run only in
chats that run as that agent (see [Custom agents](./custom-agents.md)).

The hook's **id** is the file name without `.json`. Use letters, digits, `.`,
`_` and `-` (for example `lint-on-save.json`).

## File format

```json
{
  "version": 1,
  "name": "Lint on save",
  "description": "Runs the linter on TypeScript files",
  "enabled": true,
  "trigger": "fileSave",
  "matcher": "src/**/*.ts",
  "action": { "type": "shell", "command": "bun run lint" },
  "timeout": 60,
  "confirm": { "message": "Run the linter?", "options": [{ "label": "Run", "value": "run" }, { "label": "Skip", "value": "skip" }] }
}
```

| Field | Required | Meaning |
|-------|----------|---------|
| `version` | no (default `1`) | File format version. Always write `1`. |
| `name` | no (default: the id) | Display name. |
| `description` | no | Shown on the hook's page. |
| `enabled` | no (default `true`) | `false` keeps the hook without running it. |
| `trigger` | yes | When the hook runs (see below). |
| `matcher` | no | A string or a list of strings that narrows when it runs (see below). No matcher = always. |
| `action` | yes | `{ "type": "shell", "command": "...", "cwd": "optional/dir" }` or `{ "type": "agent", "prompt": "..." }`. |
| `timeout` | no (default `60`) | Seconds before a shell command is killed (1–900). |
| `confirm` | no | `true`, or `{ "message", "options": [{ "label", "value" }] }`, to ask before running. |

Unknown keys are ignored. A file that does not validate is listed in the Hooks
panel as **Invalid** with the reason; the other hooks keep working.

## Triggers

| Trigger | Label | Matcher | Can block |
|---------|-------|---------|-----------|
| `promptSubmit` | Prompt Submit | — | yes |
| `agentStop` | Agent Stop | — | |
| `sessionStart` | Session Start | — | |
| `preCompact` | Pre Compaction | — | |
| `postCompact` | Post Compaction | — | |
| `preToolUse` | Pre Tool Use | tool matchers | yes |
| `postToolUse` | Post Tool Use | tool matchers | |
| `fileCreate` | File Create | file globs | |
| `fileSave` | File Save | file globs | |
| `fileDelete` | File Delete | file globs | |
| `preTaskExecution` | Pre Task Execution | — | |
| `postTaskExecution` | Post Task Execution | — | |
| `manual` | Manual | — | |

`manual` hooks run when the user presses **Run** on the hook's page.

### Agent events

Hooks on agent events run in every chat, with both agent backends.

| Trigger | Runs | Shell output goes to | A failing shell command |
|---------|------|----------------------|-------------------------|
| `promptSubmit` | when a message is sent, before the agent sees it | the message's context | blocks the message (the chat shows why) |
| `sessionStart` | on the first message of a new session | the message's context | is reported in the context |
| `preToolUse` | before an allowed tool call, with its final input | the agent, with the tool's result | blocks the call (the agent gets the reason as the tool's error) |
| `postToolUse` | after a tool call, success or error | the agent, with the tool's result | asks the agent to fix what it reports |
| `agentStop` | when the agent finishes its turn (not when stopped) | the next message | starts a follow-up turn to fix it (at most 3 in a row) |
| `preCompact` | before the conversation is compacted (`/compact` or automatic) | the context after compaction | is reported in the context |
| `postCompact` | after it was compacted | the next message | is reported in the context |

Output reaches the agent wrapped in `<hook_output hook="…" trigger="…">`. An
agent action adds its `prompt` to the context the same way; on `agentStop` it
starts a follow-up turn with the prompt. `postToolUse` hooks also get
`NEXGILE_TOOL_OUTPUT` and `NEXGILE_TOOL_IS_ERROR` (`1` or `0`).

### File events

`fileCreate`, `fileSave` and `fileDelete` hooks run when a file under the
project root is created, saved (changed) or deleted, by you, another program or
the agent. The matcher is one or more globs relative to the project root; a
hook without one runs for every file. The app watches a project (the
workspace's default working directory, and the working directory of each chat
you send a message in) while it has an enabled file hook, and picks up new or
changed hook files within a few seconds.

- A shell action runs in the project root with the file in `NEXGILE_FILE_PATH`
  (absolute). A non-zero exit is recorded; nothing is blocked.
- An agent action starts a new chat with the hook's `prompt`, followed by the
  file's path and what happened to it.
- Folders that never hold sources (`.git`, `node_modules`, `dist`, `build`, …),
  files the agent ignore files exclude, and the app's own files in a workspace
  folder do not fire hooks. A burst of writes to one file is one event.
- A hook does not fire again for a file it just ran on (for two seconds), nor
  while the chat its agent action started for that file is still working, so a
  formatter or an agent editing the file does not loop.

Task triggers (`preTaskExecution`, `postTaskExecution`) are saved, validated and
listed, and run in a later update.

### Matchers

- **File triggers**: glob patterns relative to the project root (`src/**/*.ts`,
  `*.md`, `docs/{a,b}/*.txt`). A pattern without `/` matches the file name at any depth.
- **Tool triggers**: tool categories `read`, `write`, `shell`, `web`, `spec`, or `*`
  (any tool); `@mcp` (any MCP tool) or `@mcp.<server>` (one MCP server); anything
  else is a regular expression tested against the tool name (`^Bash$`, `Edit|Write`).

## Actions

- **Shell** (`"type": "shell"`): runs `command` through the user's shell in the
  project root (or `cwd`, absolute or relative to the project root). Event details
  are in environment variables: `NEXGILE_HOOK_ID`, `NEXGILE_HOOK_NAME`,
  `NEXGILE_HOOK_TRIGGER`, `NEXGILE_PROJECT_ROOT`, `NEXGILE_SESSION_ID`,
  `NEXGILE_WORKSPACE_ID`, `NEXGILE_WORKSPACE_PATH`, `NEXGILE_FILE_PATH`,
  `NEXGILE_TOOL_NAME`, `NEXGILE_TOOL_INPUT` (JSON) and `NEXGILE_PROMPT`.
  For triggers that can block, a non-zero exit code (or a timeout) blocks what
  triggered the hook.
- **Agent** (`"type": "agent"`): asks the agent with `prompt`. A manual run starts
  a new chat session with the prompt; on an agent event the prompt goes to the
  agent of that chat (see the table above).

Each run (output, exit code, session) is recorded in `hooks-history.jsonl` in the
workspace folder and shown on the hook's page.

## automations.json

`automations.json` keeps working unchanged. Its agent-event entries map to hook
triggers and are listed in the Hooks panel under **From automations.json**:

| automations.json event | Hook trigger |
|------------------------|--------------|
| `UserPromptSubmit` | `promptSubmit` |
| `Stop`, `SubagentStop` | `agentStop` |
| `SessionStart` | `sessionStart` |
| `PreCompact` | `preCompact` |
| `PreToolUse` | `preToolUse` |
| `PostToolUse`, `PostToolUseFailure` | `postToolUse` |

**Convert to hook file** writes `.nexgile/hooks/automation-<id>.json` (prompt
actions become agent actions, script actions shell actions; webhooks cannot be
converted) and leaves the automation in place. App events (labels, statuses,
schedules, …) stay in `automations.json`; see `automations.md`.

## Creating a hook as the agent

Write the JSON file to the project's `.nexgile/hooks/` folder (create the folder
if needed) with the fields above; the Hooks panel picks it up. Prefer the
narrowest matcher, keep commands fast, and use `manual` for hooks the user wants
to run on demand.
