# Hooks Guide

Hooks run a command, or ask the agent, when something happens: a prompt is
submitted, a tool is about to run, the agent edits a file, the agent stops, and
so on. They live in one `hooks.json` file per scope, in the Nexgile Coding
Agent's format, and are listed in the app under **Toolkit → Hooks**, whose
form creates and edits command and agent hooks in that file.

OpenCode's older hook files (one `<id>.json` per hook in a `hooks/` folder) are
moved into `hooks.json` once; see "Older hook files" below.

## hooks.json (the Coding Agent's format)

One file per scope:

| File | Scope | Runs |
|------|-------|------|
| `~/.nexgile-opencode/hooks.json` | Your machine | In every workspace |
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
  `http` or `mcp_tool`, see "Action types" below; OpenCode's older name `shell`
  is read as `command`), `command` + `args` (run
  directly, never through a shell), `cwd`, `env`, `timeoutMs` (default 10 s,
  30 s for a prompt hook, 60 s for a verifier; at most 120 s for a project file,
  600 s for the global one), `matcher` (`tools`, `excludeTools`, `paths`, `modes`,
  `subjects`), `failureMode` (`block`, `warn`, `ignore`), `enforcement`
  (`security` in the global file only: a broken hook then blocks) and `passStdin`.
  Comments and trailing commas are allowed (the app's editor reads the file the
  same way); at most 64 hooks per file.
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
    with the result; on file events it is shown as a notice. After a blocked
    PreToolUse the agent is told not to reach the same result another way (a
    script, another tool) unless the reason names the way to take, so name it
    there when there is one ("Use pnpm").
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
  - **`ask`** shows the approval card for the call at every permission level,
    Bypass permissions included. The card shows the hook's `reason` (or
    `permissionDecisionReason`) next to its id.
  - A **PermissionRequest** hook that refuses answers the card with Deny, and
    the agent is told the hook's id and reason ("Permission denied by the
    PermissionRequest hook "no-rm": …"), not that you refused. On Pi the agent
    carries on; on Claude too, while your own Deny still ends the turn.
  - An answer with an unknown top-level key, or that is not valid JSON, counts
    as a broken hook.
- **Environment:** a hook does not inherit the app's environment. It gets
  `PATH` (without relative entries or entries inside the project), `HOME`,
  `TMPDIR`, `SHELL`, `USER`, `LANG`, `LC_ALL` (the app's own UTF-8 locale; when
  it has none, `C.UTF-8` on Linux and `en_US.UTF-8` elsewhere), the display
  variables and, on
  Windows, `SystemRoot`, `COMSPEC`, `PATHEXT`, `WINDIR`, `SystemDrive` and
  `USERPROFILE`. On top
  come `NEXGILE_HOOK_EVENT`, `NEXGILE_HOOK_ID`, `NEXGILE_HOOK_SCOPE`,
  `NEXGILE_HOOK_TASK_ID`, `NEXGILE_HOOK_DEPTH`, `NEXGILE_WORKSPACE_ROOT`,
  `CLAUDE_PROJECT_DIR` and the hook's own `env`. This holds for every way a hook
  runs: its event, the **Run** button on its page, a spec task's hooks and a
  Stop hook that asks first (`confirm`). API keys and tokens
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
  again. A hook takes its place in the count as it starts, so tool calls that
  run at the same time cannot pass the limit together. Past that their hooks
  are skipped until the next turn, with one warning; a PreToolUse guard
  (`"enforcement": "security"` or `"failureMode": "block"`) still runs on every
  call.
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
  honoured, the fourth is bypassed with a warning, and so is every later block
  until the agent finishes (two hooks that each block cannot keep it working
  forever). The count starts again after a finish that no hook blocked, or with
  your next message. A UserPromptSubmit hook that refuses your message, or a
  PreCompact hook that cancels **/compact**, is shown in the chat as a warning,
  not as an error.
- **Once per change:** a ConfigChange hook runs once per change of a
  configuration file, however many chats are open (in the first chat that has
  it). One refusal keeps the loaded version for all of them.
- **TaskAbort** runs when you stop a reply (`abort.reason` `user_stop`), when a
  reply times out (`timeout`) or fails inside the app (`internal_error`). It
  does not run when the agent hands control to you on purpose (a plan to
  review, a sign-in, a new message that redirects it, a source it turned on).
- **SessionEnd** runs when a chat ends, in Claude and Pi sessions alike:
  deleted, or its agent let go of (`sessionEnd.reason` `other`), and when you
  quit the app with the chat open (`app_quit`; Claude Code format:
  `prompt_input_exit`). It runs for the chats that ran in this run of the app
  (for example one you sent a message to), not for every chat in the list. On
  quit, every chat's SessionEnd hooks run side by side and the app waits for
  them at most 5 seconds in all; a hook still running then is stopped, so keep
  quit-time cleanup short.
- **PostCompact** gets the summary the condense produced in `compact.summary`
  (Claude Code format: `compact_summary`), in Claude and Pi sessions alike.
- **File events:** PostFileCreate, PostFileSave and PostFileDelete fire only for
  the agent's own file tools (Write, Edit, MultiEdit, NotebookEdit), once per
  file it changed. A file anyone changes on disk, you in your editor included,
  fires FileChanged for the files a FileChanged hook names in `matcher.subjects`.
- **Snapshot:** a session reads its hooks once, when it starts; edits apply to
  the next session. Revoking trust in a folder stops its project hooks at once.
  A project hook you approve while a chat in that folder is open (Review hooks →
  Approve) runs in that chat from then on; a hook that is not approved, or changed
  since it was, never does. Picking another folder for an open chat brings that
  folder's project hooks and ends those of the folder it left (a folder inside the
  project with no hooks of its own keeps the project's); global hooks stay.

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
  the answer (its `structuredContent` when it has no text); an empty answer is
  no objection, like a command's empty stdout. A tool error makes a broken hook.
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

### OpenCode extensions

`hooks.json` hooks also take a few fields and events of OpenCode's own (➕).
The Coding Agent ignores them; OpenCode runs them as before.

| Extension | Meaning |
|-----------|---------|
| `name` | The name the Hooks panel shows (else `description`, else the id). |
| Events `preTaskExecution`, `postTaskExecution` | Around each task of a spec run (see "Spec task events"). `matcher.subjects` takes spec names or globs. |
| Event `manual` | Runs only when you press **Run** on the hook's page. |
| `"newChat": true` (agent hooks) | Starts a new chat with the hook's `prompt` (the file's path and what happened to it follow), instead of adding to the running conversation. What an agent action on a file trigger did. The chat has the hook's and the file's name. When the same chat saves that file again, the hook goes on in the chat it started, until you write there, archive it or delete it. |
| Agent hooks on other events | An agent hook on TaskStart, UserPromptSubmit, PreToolUse, PreCompact, PostCompact, Stop or the spec task events adds its `prompt` to the conversation (on Stop: a follow-up turn), as OpenCode's agent action did. |
| `confirm` (Stop hooks) | `true` or `{ "message", "options": [{ "label", "value" }] }` (at most 10): the chat asks before the hook runs, and the choice reaches it as `NEXGILE_CONFIRM_VALUE` / `NEXGILE_CONFIRM_LABEL` (commands) or `{{confirm.value}}` / `{{confirm.label}}` (prompts). |

A hook with `newChat` or `confirm` is part of what you approve, like its command.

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


## The Hooks panel

| Scope | File | Applies to |
|-------|------|------------|
| Project (shown as "Workspace") | `<project root>/.nexgile/hooks.json` | Sessions working in that project |
| Global | `~/.nexgile-opencode/hooks.json` | Every workspace |

A hook with a `cwd` of its own runs there. When that folder is missing, the hook
fails and its command does not run in another folder.

The **project root** is the session's working directory; without one, the
workspace's default working directory; without that, the workspace folder.

The panel's form creates, edits, turns on and off, runs and deletes the
command and agent hooks of these files. It edits the file as text: your
comments, the other hooks and the fields the form does not show (`env`,
`failureMode`, `matcher.excludeTools`, …) stay as you wrote them. Hooks of
other types (prompt, verifier, http, mcp_tool), and events the form does not
offer, are listed read-only; edit them in the file.

A custom agent can carry hooks too, in its `hooks` field: they run only in
chats that run as that agent (see [Custom agents](./custom-agents.md)).

### Approval (project hooks)

Project hooks (the project's `.nexgile/hooks.json` and the hooks of the
project's custom agents) run only in a **trusted** folder, and only after the
user **approved** them on this computer. A repository you clone runs none of
its hooks until then. The chat shows **Review hooks**, which lists each hook's
id, event and the exact executable and arguments (or the agent prompt):
**Approve** lets them run, **Never** keeps the folder's project hooks off and
stops asking.

- An approval is bound to what the hook runs: its event, matcher, command and
  arguments (or prompt), working directory, environment, timeout,
  `failureMode`, `newChat` and `confirm`, plus the contents of every script it
  runs: a program named by path (`./tools/check`), the script an interpreter
  runs (`bash scripts/hook.sh`, `node tools/lint.js`), the scripts a
  `sh -c "<line>"` line runs, and any word with a script extension. Files a
  hook only reads or writes (a log) are not part of it.
  Changing any of them stops the hook until it is approved again. The name,
  description and `enabled` are not part of it.
- **Revoke Hook Approval** (command palette, Hooks panel) forgets the folder's
  decisions; running chats stop its hooks at their next event.
- Hooks created or edited in the app are approved as they are saved. Global
  hooks are the user's own and need no approval.
- Decisions live in `~/.nexgile-opencode/hook-approvals.json` on this computer; it is
  never exported, and the agent can't change it without asking.
- A project hook can block a step, but never approve one: it cannot answer
  "allow" for a tool call or a permission request.

So a hook the agent writes (see below) waits for the user's approval before it
runs.

## Older hook files (migrated once)

Before `hooks.json`, OpenCode kept one hook per file, `.nexgile/hooks/<id>.json`
and `~/.nexgile-opencode/hooks/<id>.json`, with a `trigger`, a `matcher` and a `shell` or
`agent` action. The app moves those files into the scope's `hooks.json` once,
when it starts and whenever it loads a folder's hooks:

| Older trigger | hooks.json event |
|---------------|------------------|
| `sessionStart` | `TaskStart`, for new sessions (`matcher.subjects: ["new"]`) |
| `promptSubmit` | `UserPromptSubmit` |
| `preToolUse` / `postToolUse` | `PreToolUse` / `PostToolUse` |
| `preCompact` / `postCompact` | `PreCompact` / `PostCompact` |
| `agentStop` | `Stop` |
| `fileCreate` / `fileSave` / `fileDelete` | `PostFileCreate` / `PostFileSave` / `PostFileDelete`, globs in `matcher.paths` |
| `preTaskExecution`, `postTaskExecution`, `manual` | the same names (OpenCode extensions) |

- **File hooks now fire on the agent's edits only.** The older file triggers
  watched the disk; `PostFile*` events fire for the agent's own file tools.
  The report says so for each file hook; to run on any change, add a
  `FileChanged` hook naming the files in `matcher.subjects`.
- **Tool matchers** become explicit `matcher.tools` lists: a category
  (`read`, `write`, `shell`, `web`, `spec`) lists its tools in both backends'
  spellings, `@mcp` becomes `mcp:*/*` and `@mcp.<server>` `mcp:<server>/*`. A
  regular expression that is only names and `.*` is kept as names and `*`
  wildcards; any other one cannot be expressed, so that hook is written
  disabled and the report says why.
- **Shell actions** become `command` hooks: plain words are split into
  `command` + `args`; a line with shell syntax (pipes, `&&`, variables, …) runs
  as written through `sh -c` (`cmd.exe /d /s /c` on Windows), with the event's
  file as `$1` where it read `$NEXGILE_FILE_PATH`. `cwd` and the timeout are
  kept (clamped to 120 s for a project file, 600 s for the global one), and
  `"failureMode": "block"` keeps a failure blocking as before.
  `NEXGILE_PROJECT_ROOT` becomes `NEXGILE_WORKSPACE_ROOT` and
  `NEXGILE_SESSION_ID` `NEXGILE_HOOK_TASK_ID`; variables hooks.json hooks do not
  set (the tool's name and input, the prompt, …) are named in the report: the
  event's JSON on stdin has them.
- **Agent actions** become `agent` hooks; on a file trigger with
  `"newChat": true`. `confirm` on an Agent Stop hook is kept.
- **Ids** are the file names, lowercased. An id `hooks.json` already has gets
  `-migrated` (`lint-migrated`); the run history and approvals follow the new
  id. A `hooks.json` holds at most 64 hooks: hooks past that are written
  disabled.
- An existing `hooks.json` is merged into, with its comments, its hooks and
  its layout kept. Each scope is written once, atomically, and only after the
  merged file was checked to load.
- The originals move to `hooks.migrated/` next to `hooks/`, with
  `migration-report.json`. The Hooks panel shows the report (each hook's old
  trigger → new event and what behaves differently), and so does the Output
  panel's Hooks channel.
- A project's files move only once the folder is trusted; until then they are
  neither moved nor run, and the panel says so.
- If the move fails (an invalid `hooks.json`, a disk error), nothing changes:
  the files stay in `hooks/`, do not run, and the panel shows the error with
  **Retry**. A migrated hook never runs twice.

## The form's events

The Hooks panel, its form, the hook review and Settings → Hooks name every hook
by its hooks.json event, and the form's two actions by their hooks.json types:
`command` (run a command) and `agent` (ask the agent). The events the form can
edit:

| Event | Matcher | Can block | Older trigger (hook files) |
|-------|---------|-----------|----------------------------|
| `UserPromptSubmit` | — | yes | Prompt Submit (`promptSubmit`) |
| `Stop` | — | yes (sends the agent back to work) | Agent Stop (`agentStop`) |
| `TaskStart` | — | yes | Session Start (`sessionStart`) |
| `PreCompact` | — | yes | Pre Compaction (`preCompact`) |
| `PostCompact` | — | | Post Compaction (`postCompact`) |
| `PreToolUse` | tools | yes | Pre Tool Use (`preToolUse`) |
| `PostToolUse` | tools | | Post Tool Use (`postToolUse`) |
| `PostFileCreate` | file globs | | File Create (`fileCreate`) |
| `PostFileSave` | file globs | | File Save (`fileSave`) |
| `PostFileDelete` | file globs | | File Delete (`fileDelete`) |
| `preTaskExecution` | spec names | yes | Pre Task Execution (OpenCode extension) |
| `postTaskExecution` | spec names | | Post Task Execution (OpenCode extension) |
| `manual` | — | | Manual (OpenCode extension) |

The last three are OpenCode-only events and keep their names (see
[OpenCode extensions](#opencode-extensions)). The older trigger names appear
only in the migration report, which says what each hook file had.

A command hook follows the hooks.json contract above (event JSON on stdin,
exit 2 blocks, a JSON answer hands the agent text). An agent hook hands the
agent its `prompt`; on a file event with `newChat` it starts a new chat instead, one for each file.

### Spec task events

`preTaskExecution` and `postTaskExecution` hooks run around each task of a spec
run (**Run Task** or **Run all Tasks** on a spec's Tasks tab). The matcher
(`matcher.subjects`) is a list of spec names or globs (`checkout`, `billing-*`);
a hook without one runs for every spec. Commands get `NEXGILE_SPEC_NAME`,
`NEXGILE_TASK_ID`, `NEXGILE_TASK_TITLE` and `NEXGILE_TASK_ATTEMPT`.

- **`preTaskExecution`** runs before the task's chat starts, hook by hook. A
  command that fails (a non-zero exit or a timeout) stops the task: it fails
  without a retry, goes back to to-do in `tasks.md`, and the spec page says
  which hook stopped it and why. A command's output, and an agent hook's
  `prompt`, are added to the task's prompt as
  `<hook_output hook="…" trigger="preTaskExecution" spec="…" task="…">`.
- **`postTaskExecution`** runs after the task is done or failed (not when the
  run was stopped, the task was skipped, or a Pre Task hook stopped it), with
  `NEXGILE_TASK_STATUS` (`done` or `failed`) and, for a failed task,
  `NEXGILE_TASK_REASON`. An agent hook's `prompt` goes to the task's chat as a
  follow-up turn; a command that fails sends its output to that chat so the
  agent fixes it. `postTaskExecution` hooks do not hold back the next task.

Each run of a panel hook (output, exit code, session, the spec task it ran
for) is recorded in `hooks-history.jsonl` in the workspace folder and shown on
the hook's page.

A spec task's hooks get the same JSON on stdin as an event hook, with the task
under `specTask` (`specName`, `taskId`, `taskTitle`, `attempt`, and after the
task `status` and `reason`); a Stop hook that asks first gets your choice under
`confirm` (`value`, `label`).

### Run history and the Output panel

Every hook run is one line in **Settings → Output → Hooks**, in one format
whatever file the hook is in: `PreToolUse hook "lint" (global): exited 2 in 40 ms
— blocked: Use pnpm`. A run the hook ended on purpose is labelled for what it
did, never as a failure:

| Outcome | Output level | Run history badge |
|---------|--------------|-------------------|
| Ran, nothing to say or let the action through | INFO | Succeeded |
| Refused the action (exit 2, `deny`, a "no") | WARN | Blocked |
| Skipped on purpose (an agent hook's instruction already given this message, a model-request limit) | INFO | Skipped |
| Could not do its job (another exit code, a broken answer, a timeout) | ERROR | Failed |

A broken hook's warning in the chat (for example "… failed: timed out") is
saved with the chat, so it is still there after a restart.

## automations.json

`automations.json` keeps working unchanged. Its agent-event entries map to hook
events and are listed in the Hooks panel under **From automations.json**:

| automations.json event | Hook event |
|------------------------|------------|
| `UserPromptSubmit` | `UserPromptSubmit` |
| `Stop`, `SubagentStop` | `Stop` |
| `SessionStart` | `TaskStart` |
| `PreCompact` | `PreCompact` |
| `PreToolUse` | `PreToolUse` |
| `PostToolUse`, `PostToolUseFailure` | `PostToolUse` |

**Convert to hook** adds an `automation-<id>` entry to the project's
`hooks.json` (prompt actions become agent hooks, script actions command hooks;
webhooks cannot be converted) and leaves the automation in place. App events
(labels, statuses, schedules, …) stay in `automations.json`; see
`automations.md`.

## Creating a hook as the agent

Add an entry to the `hooks` list of the project's `.nexgile/hooks.json` (create
the file with `{ "version": 1, "hooks": [] }` if needed) with the fields above;
the Hooks panel picks it up. Keep the file's comments and the other hooks as
they are, prefer the narrowest matcher, keep commands fast, and use the
`manual` event for hooks the user wants to run on demand.
