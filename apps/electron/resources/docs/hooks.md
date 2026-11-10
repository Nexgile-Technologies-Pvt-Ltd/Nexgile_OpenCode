# Hooks Guide

Hooks run a shell command, or ask the agent, when something happens: a prompt is
submitted, a tool is about to run, a file is saved, the agent stops, and so on.
They are JSON files, one hook per file (like Kiro's `.kiro/hooks/<id>.json`), and
are listed in the app under **Customize → Hooks**.

## hooks.json (the Coding Agent's format)

Hooks can also be written in one `hooks.json` file per scope, in the same format
as the Nexgile Coding Agent:

| File | Scope | Runs |
|------|-------|------|
| `~/.nexgile/hooks.json` | Your machine | In every workspace |
| `<project root>/.nexgile/hooks.json` | One project | Only once the folder is trusted |

```jsonc
{
  "version": 1,
  "hooks": [
    {
      // Typecheck before the agent may say it's finished
      "id": "typecheck-before-done",
      "event": "BeforeTaskComplete",
      "command": "sh",
      "args": ["-c", "pnpm check-types 1>&2 || exit 2"],
      "timeoutMs": 120000
    }
  ]
}
```

- **Fields:** `id` (lowercase letters, digits, `.`, `_`, `-`, at most 64), `event`,
  `description`, `enabled`, `type` (`command`, `prompt`, `verifier`, `agent`,
  `http` or `mcp_tool`, see "Action types" below), `command` + `args` (run
  directly, never through a shell), `cwd`, `env`, `timeoutMs` (default 10 s,
  30 s for a prompt hook, 60 s for a verifier; at most 120 s for a project file,
  600 s for the global one), `matcher` (`tools`, `excludeTools`, `paths`, `modes`,
  `subjects`), `failureMode` (`block`, `warn`, `ignore`), `enforcement`
  (`security` in the global file only: a broken hook then blocks) and `passStdin`.
  Comments and trailing commas are allowed; at most 64 hooks per file.
- **Events:** the 39 events of the Coding Agent: TaskStart, UserPromptSubmit,
  UserPromptExpansion, InstructionsLoaded, MessageDisplay, PreToolUse,
  PermissionRequest, PostToolUse, PostToolUseFailure, PostToolBatch,
  PostFileCreate/Save/Delete, Notification, PreCompact, PostCompact,
  SubagentStart, SubagentStop, TeammateIdle, Stop, TeamTaskCreated,
  TeamTaskCompleted, BeforeTaskComplete, TaskComplete, TaskAbort,
  PermissionDenied, StopFailure, SessionEnd, ConfigChange, CwdChanged,
  DirectoryAdded, FileChanged, Elicitation, ElicitationResult, Setup,
  ThreadCreated, ThreadReported, WorktreeCreate and WorktreeRemove (PostToolBatch,
  TeammateIdle, the team events, PermissionDenied, Elicitation and the worktree
  events come from Claude sessions). OpenCode's trigger names (`sessionStart`,
  `promptSubmit`, `agentStop`, `fileSave`, …) and Claude Code's `SessionStart`,
  `TaskCreated`, `TaskCompleted` are read as the matching event.
- **Contract:** each hook gets the event's JSON payload on stdin (`version`,
  `event`, `hook_event_name`, `session`, `workspace`, plus the event's own key).
  - Exit 0: stdout that starts with `{` is read as a JSON answer (below); plain
    text is ignored, except on Claude Code hooks for UserPromptSubmit and
    SessionStart, where it goes to the agent.
  - Exit 2: blocks on an event that can block. The reason is stderr, or stdout
    when stderr is empty, so `sh -c "pnpm lint || exit 2"` blocks with the lint
    output. On PostToolUse and PostToolUseFailure the reason goes to the agent
    with the result; on file events it is shown as a notice.
  - Any other exit (1 included) never blocks: it is reported as a broken hook
    and handled by `failureMode` (`warn` by default).
- **JSON answers:** both vocabularies are read.
  - Nexgile: `decision` (`allow`, `ask`, `deny`; `approve` and `block` are
    read as `allow` and `deny`), `reason`, `agentContext`.
  - Claude Code: `continue`, `stopReason`, `suppressOutput`, `systemMessage`
    (shown as a notice) and `hookSpecificOutput` with `hookEventName` (it must
    name the running event), `permissionDecision` +
    `permissionDecisionReason`, `additionalContext`, `updatedInput`,
    `decision.behavior` (PermissionRequest), `displayContent`
    (MessageDisplay), `watchPaths` (TaskStart, CwdChanged, FileChanged) and
    `action` + `content` (Elicitation).
  - `permissionDecision` wins over `decision.behavior`, which wins over
    `decision`. `continue: false` blocks with `stopReason`.
  - **`updatedInput`** (PreToolUse) replaces the tool's arguments: the
    permission check judges the rewritten call and the approval card shows it.
    `{"hookSpecificOutput":{"hookEventName":"PreToolUse","updatedInput":{"command":"pnpm test"}}}`
    runs `pnpm test` instead of `npm test`. When two hooks rewrite a call, the
    first one wins.
  - **`ask`** shows the approval card for the call in every permission mode,
    Execute included.
  - An answer with an unknown top-level key, or that is not valid JSON, counts
    as a broken hook.
- **Environment:** a hook does not inherit the app's environment. It gets
  `PATH` (without relative entries or entries inside the project), `HOME`,
  `TMPDIR`, `SHELL`, `USER`, `LANG`, `LC_ALL`, the display variables and, on
  Windows, `SystemRoot`, `COMSPEC`, `PATHEXT`, `WINDIR`, `SystemDrive` and
  `USERPROFILE`. On top
  come `NEXGILE_HOOK_EVENT`, `NEXGILE_HOOK_ID`, `NEXGILE_HOOK_SCOPE`,
  `NEXGILE_HOOK_TASK_ID`, `NEXGILE_HOOK_DEPTH`, `NEXGILE_WORKSPACE_ROOT`,
  `CLAUDE_PROJECT_DIR` and the hook's own `env`. API keys and tokens
  (`GITHUB_TOKEN`, `ANTHROPIC_API_KEY`, …) reach a hook only when its `env`
  sets them. `env` cannot set `PATH`, `NODE_OPTIONS`, `LD_PRELOAD`,
  `LD_LIBRARY_PATH`, `DYLD_*`, `SHELL`, `IFS` or `NEXGILE_*`. A hook started
  by a hook runs no hooks of its own.
- **Variables for the agent's commands:** a TaskStart, CwdChanged or
  FileChanged hook (Claude Code's `SessionStart`, `CwdChanged`,
  `FileChanged`) also gets `NEXGILE_ENV_FILE` and `CLAUDE_ENV_FILE`, one
  file under both names. Lines it appends there (`export NAME=value`, or a
  plain `NAME=value`) set those variables for every shell command the agent
  runs after it, in both backends:
  `cd "$NEXGILE_WORKSPACE_ROOT" && direnv export bash >> "$NEXGILE_ENV_FILE"`.
  TaskStart's file is emptied as the session starts (new or reopened), so its
  hooks write it afresh. CwdChanged and FileChanged share one, emptied at each
  change of directory before CwdChanged runs, so what they wrote lasts until
  the next change. Claude sessions run the files before each Bash command, as
  Claude Code does; Pi sessions give the command what the files leave in the
  environment (set and unset), whatever shell runs it. On Windows a Pi session
  reads them without running them, and only when every line is a plain
  assignment. The files live in the session's folder (`hook-env/`).
- **Limits per turn:** the tool events (PreToolUse, PostToolUse,
  PostToolUseFailure) may run 32 hooks and spend 60 seconds in one turn, and
  the file events (PostFileCreate, PostFileSave, PostFileDelete) the same
  again. Past that their hooks are skipped until the next turn, with
  one warning; a PreToolUse guard (`"enforcement": "security"` or
  `"failureMode": "block"`) still runs on every call.
- **Matchers:** `tools` takes the app's tool names, the Coding Agent's names
  (`execute_command`, `read_file`, `write_to_file`, `apply_diff`, …),
  `mcp:<server>/<tool>` (with `*` wildcards) and `custom:<name>`;
  `excludeTools` takes the same. `modes` takes `code`, `chat` and `plan`
  (`ask` and `architect` are read as `chat` and `plan`). `paths` takes globs
  relative to the project, and `subjects` the event's subject (for example the
  file for FileChanged or the source for ConfigChange).
- **Blocking:** TaskStart, UserPromptSubmit, UserPromptExpansion, PreToolUse
  (before any approval card), PermissionRequest, PreCompact, ConfigChange,
  Elicitation and the completion events. A BeforeTaskComplete, Stop or
  SubagentStop block sends the agent back to work; three blocks in a row are
  honoured, the fourth is bypassed with a warning.
- **File events:** PostFileCreate, PostFileSave and PostFileDelete fire only for
  the agent's own file tools (Write, Edit, MultiEdit, NotebookEdit), once per
  file it changed. A file anyone changes on disk, you in your editor included,
  fires FileChanged for the files a FileChanged hook names in `matcher.subjects`.
- **Snapshot:** a session reads its hooks once, when it starts; edits apply to
  the next session. Revoking trust in a folder stops its project hooks at once.

### Action types

Each type answers the way a command does at exit 0, so the JSON answers above
apply to all of them.

| `type` | What it does | Fields |
|--------|--------------|--------|
| `command` | Runs a program with the event's JSON on stdin. | `command`, `args`, `cwd`, `env` |
| `prompt` | Asks a model a yes/no question about the event. | `prompt`, `apiConfigId` (global only) |
| `verifier` | A prompt hook whose model may first search and read the project. | `prompt`, `apiConfigId` (global only) |
| `agent` | Hands the running agent an instruction after the turn's tool results. | `prompt` (`{{filePath}}` is the file) |
| `http` | POSTs the event's JSON to a URL and reads the answer. | `url`, `headers`, `allowedEnvVars` |
| `mcp_tool` | Calls a tool of an MCP server enabled in the session. | `server`, `tool`, `input` |

```jsonc
{
  "version": 1,
  "hooks": [
    { "id": "no-deletes", "event": "PreToolUse", "type": "prompt",
      "matcher": { "tools": ["Bash"] },
      "prompt": "Does this command delete files outside build/? $ARGUMENTS" },
    { "id": "todo-check", "event": "BeforeTaskComplete", "type": "verifier",
      "prompt": "Is the task finished, with no TODO left in the files it changed?" },
    { "id": "policy", "event": "PreToolUse", "type": "http",
      "url": "https://hooks.example.com/check",
      "headers": { "Authorization": "Bearer $POLICY_TOKEN" }, "allowedEnvVars": ["POLICY_TOKEN"] },
    { "id": "ticket", "event": "TeamTaskCompleted", "type": "mcp_tool",
      "server": "linear", "tool": "add_comment", "input": { "body": "${task.subject} is done" } }
  ]
}
```

- **prompt:** `$ARGUMENTS` in the question stands for the event's JSON; without
  it the JSON follows the question. The model answers `{"ok": true}` or
  `{"ok": false, "reason": "…"}`. A "no" refuses on an event that can block
  (PreToolUse denies the call with the model's reason; BeforeTaskComplete,
  Stop and SubagentStop send the agent back to work) and goes to the agent on
  the others. A reply without a verdict is asked once more, then the hook
  counts as broken. Prompt and verifier hooks run on the file events,
  PostToolUse, PostToolUseFailure, PermissionDenied, ThreadCreated,
  ThreadReported, PreToolUse, UserPromptSubmit, UserPromptExpansion,
  BeforeTaskComplete, SubagentStop, TeammateIdle, the team events, Stop and
  PostToolBatch.
- **verifier:** the model may `grep`, `glob` and `read` inside the project for 5
  turns, read-only. It never sees `.env` files, keys, or files the agent
  ignores. The 6th turn may only answer, so a run makes at most 7 requests.
- **Model:** Settings → AI → **Model for prompt hooks** picks the connection's
  fast model (the default) or the session's model. A global hook's
  `apiConfigId` names a model of the session's connection; in a project file
  it is ignored with a warning.
- **agent:** at most 5 instructions per message you send, and each hook once
  per file.
- **http:** a 2xx with an empty body is no opinion; a 2xx with a JSON object is
  the answer (`{"decision": "deny", "reason": "…"}` refuses). Another status, a
  redirect (never followed), a body that is not JSON or over 1 MB, a failed
  connection or a timeout make a broken hook. Header values may read
  environment variables (`$NAME`, `${NAME}`) only when `allowedEnvVars` lists
  them. A project hook reads none unless the global file allows them too. The
  request sets `Content-Type`, `Content-Length`, `Host` and the connection
  headers itself. http and mcp_tool hooks run on every event except
  WorktreeCreate, WorktreeRemove and Setup.
- **mcp_tool:** `server` is the slug of a source enabled in the session.
  `${path}` in `input` reads the event's JSON (`${tool.arguments.command}`); a
  value that is only a placeholder keeps its type. The tool's text is read as
  the answer; a tool error makes a broken hook.
- **Limits:** prompt and verifier hooks may make 8 model requests per turn. The
  last 2 are kept for hooks whose "no" refuses, so the other hooks stop at 6
  (with one warning). UserPromptSubmit and UserPromptExpansion hooks have their
  own 8 per message. Past the limit, a refusing hook is skipped with a warning
  each time, and one with `"failureMode": "block"` refuses instead.
- **`security`** (global file only):
  `"security": { "allowedHttpHookUrls": ["https://hooks.example.com/*"], "httpHookAllowedEnvVars": ["POLICY_TOKEN"], "allowProjectModelHooks": false }`.
  `allowedHttpHookUrls` limits where any http hook may post (`*` matches
  anything). `httpHookAllowedEnvVars` is the only list of variables any http
  hook may read. `allowProjectModelHooks: false` stops every project prompt,
  verifier and agent hook.

Hook files in `.nexgile/hooks/<id>.json` (below) keep working as before.

## Claude Code hooks

Hooks written for Claude Code run here too, with Claude Code's payload and
answers, in Claude and Pi sessions alike:

| File | Scope |
|------|-------|
| `~/.claude/settings.json` (or `$CLAUDE_CONFIG_DIR/settings.json`) | Your machine |
| `<project root>/.claude/settings.json` | The project |
| `<project root>/.claude/settings.local.json` | The project (ids start with `local-`) |

A hooks.json may also be written in Claude Code's shape (`hooks` is an object
keyed by event, `version` optional).

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "Bash", "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PROJECT_DIR}/.claude/hooks/guard.js"] }] }
    ]
  }
}
```

- **Names:** each handler becomes a hook named `claude-<event>-<group>-<handler>`
  (`claude-pretooluse-0-0` above). The Hooks panel lists it with a
  **Claude format** badge; hover it for the Claude Code event it was written for.
- **Trust:** nothing about these hooks is trusted more than a hook you wrote.
  A project file's hooks run only in a trusted folder and once you approved them
  (Review Workspace Hooks), and a changed hook or script needs approval again.
  Your own `~/.claude/settings.json` needs no approval. In Claude sessions the
  app runs these hooks itself; Claude Code does not run them a second time.
- **Events:** `SessionStart` runs on TaskStart (`startup` is a new task, `resume`
  a resumed one) and cannot block; `TaskCreated` and `TaskCompleted` run on the
  team task events; the other Claude Code events keep their names. An event with
  no counterpart (`PreModelSwitch`, …) is skipped with a warning.
- **Matchers:** `*`, `""` or no matcher match everything. `Bash`, `Edit|Write`,
  `^(Edit|Write)$` and `mcp__<server>__<tool>` (or `mcp__<server>__.*`) name
  tools; on other events the matcher is the subject (`manual`/`auto` for
  PreCompact, `permission_prompt` for Notification, file names for FileChanged).
  An alternative with no counterpart, such as the regex `Edit.*`, is dropped with
  a warning, and a group left with nothing to match is skipped.
- **Commands:** with `args`, `command` and `args` run as they are, after the
  literal `${CLAUDE_PROJECT_DIR}` is replaced with the project root. Without
  `args`, the string runs through `sh -c` (`"shell": "bash"` runs `bash -c`,
  `"shell": "powershell"` runs `pwsh`; on Windows Git for Windows' bash), with
  `CLAUDE_PROJECT_DIR` in its environment. `timeout` is in seconds;
  `"onFailure": "block"` makes a broken hook block. Only `command` handlers run
  for now; another type, or a field such as `if` or `async`, skips the handler
  with a warning.
- **What the hook reads:** Claude Code's document on stdin: `session_id`, `cwd`,
  `hook_event_name` and the event's own fields (`tool_name`, `tool_input`,
  `tool_use_id`, `prompt`, `source`, `stop_hook_active`,
  `last_assistant_message`, …), with the app's own payload under `nexgile`.
- **What it may answer:** everything in the JSON answers above. Plain stdout of a
  `SessionStart` or `UserPromptSubmit` hook is context for the agent; exit 2 from
  a `PermissionRequest` hook changes nothing (use `decision.behavior`);
  `continue: false` from `Stop` and `SubagentStop` is ignored.
- `"disableAllHooks": true` makes a file contribute nothing.

### Hooks in skills

A skill's front matter may declare hooks in the same shape:

```markdown
---
name: secure-release
description: Tag a release, with a check before every command
hooks:
  PreToolUse:
    - matcher: Bash
      hooks:
        - type: command
          command: node
          args: ["scripts/release-guard.js"]
---
```

They are registered when the skill is used in a session (you mention it, or the
agent reads its SKILL.md) and run from then until the session ends. Each is
named `<skill>/claude-<event>-<group>-<handler>`. `once: true` removes a hook
after its first successful run (in skills only). A project skill's hooks
(`.agents/skills`) need the folder's trust and your approval like the project's
other hooks; a skill of your own needs nothing more than its use.


## Where hook files live

| Scope | Location | Applies to |
|-------|----------|------------|
| Project (shown as "Workspace") | `<project root>/.nexgile/hooks/<id>.json` | Sessions working in that project |
| Global | `~/.nexgile/hooks/<id>.json` | Every workspace |

The **project root** is the session's working directory; without one, the
workspace's default working directory; without that, the workspace folder.

A custom agent can carry hooks too, in its `hooks` field: they run only in
chats that run as that agent (see [Custom agents](./custom-agents.md)).

### Approval (project hooks)

Project hooks (hook files in `.nexgile/hooks/`, the project's
`.nexgile/hooks.json`, and the hooks of the project's custom agents) run only
in a **trusted** folder, and only after the user **approved** them on this
computer. A repository you clone runs none of its
hooks until then. The chat shows **Review hooks**, which lists each hook's id,
event and the exact executable and arguments (or the agent prompt): **Approve**
lets them run, **Never** keeps the folder's project hooks off and stops asking.

- An approval is bound to what the hook runs: its trigger, matcher, command (or
  prompt), working directory, timeout and confirm options, plus the contents of
  every script it runs: a program named by path (`./tools/check`), the script
  an interpreter runs (`bash scripts/hook.sh`, `node tools/lint.js`) and any
  word with a script extension. Files a hook only reads or writes (a log) are
  not part of it.
  Changing any of them stops the hook until it is approved again. The name,
  description and the Enabled switch are not part of it.
- **Revoke Hook Approval** (command palette, Hooks panel) forgets the folder's
  decisions; running chats stop its hooks at their next event.
- Hooks created or edited in the app are approved as they are saved. Global
  hooks are the user's own and need no approval.
- Decisions live in `~/.nexgile/hook-approvals.json` on this computer; it is
  never exported, and the agent can't change it without asking.
- A project hook can block a step, but never approve one: it cannot answer
  "allow" for a tool call or a permission request.

So a hook file the agent writes (see below) waits for the user's approval
before it runs.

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
| `preTaskExecution` | Pre Task Execution | spec names | yes |
| `postTaskExecution` | Post Task Execution | spec names | |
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

### Spec task events

`preTaskExecution` and `postTaskExecution` hooks run around each task of a spec
run (**Run Task** or **Run all Tasks** on a spec's Tasks tab). The matcher is a
list of spec names or globs (`checkout`, `billing-*`); a hook without one runs
for every spec. Commands get `NEXGILE_SPEC_NAME`, `NEXGILE_TASK_ID`,
`NEXGILE_TASK_TITLE` and `NEXGILE_TASK_ATTEMPT`.

- **Pre Task Execution** runs before the task's chat starts, hook by hook. A
  command that fails (a non-zero exit or a timeout) stops the task: it fails
  without a retry, goes back to to-do in `tasks.md`, and the spec page says
  which hook stopped it and why. A command's output, and an agent action's
  `prompt`, are added to the task's prompt as
  `<hook_output hook="…" trigger="preTaskExecution" spec="…" task="…">`.
- **Post Task Execution** runs after the task is done or failed (not when the
  run was stopped, the task was skipped, or a Pre Task hook stopped it), with
  `NEXGILE_TASK_STATUS` (`done` or `failed`) and, for a failed task,
  `NEXGILE_TASK_REASON`. An agent action's `prompt` goes to the task's chat as a
  follow-up turn; a command that fails sends its output to that chat so the
  agent fixes it. Post Task hooks do not hold back the next task.

Each run is in the hook's run history with the spec task it ran for.

### Matchers

- **File triggers**: glob patterns relative to the project root (`src/**/*.ts`,
  `*.md`, `docs/{a,b}/*.txt`). A pattern without `/` matches the file name at any depth.
- **Spec task triggers**: spec names or globs (`checkout`, `billing-*`).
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
