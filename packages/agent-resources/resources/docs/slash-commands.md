# Slash commands

Type `/` in the composer to open the command menu. Keep typing to narrow it
(`/plugin:` lists one plugin's commands). Pick an entry with the arrow keys and
Enter, or click it.

| Section | Entries | What picking one does |
|---|---|---|
| Permissions | Manual, Edit automatically, Plan, Auto, Bypass permissions | switches the chat's permission level |
| Agents | your user and workspace agents, as `/agent-id` | switches the chat to that agent ([Custom agents](./custom-agents.md)) |
| Sub-agents | `/context-gatherer`, `/general-task-execution` | types the command; add your request and send |
| Skills | every skill, as `/skill-name` | types the command; add what it should work on and send |
| Plugin commands | each installed plugin's commands, as `/plugin:command` | types the command; add its arguments and send |
| Steering | steering files that are not always included, as `/steering-name` | types the command; add your message and send |
| Commands | Compact Context (`/compact`), Run workflow (`/workflow-run`) when workflows are on | runs it |
| Recent Working Directories | folders you worked in | switches the chat's working directory |

You can also type a command in full and send it, for example
`/context-gatherer how are orders saved?`.

## What each command sends

- **`/skill-name text`** mentions the skill, so the agent reads its `SKILL.md`
  before it starts. A plugin's skill also runs as `/plugin:skill-name`.
- **`/plugin:command args`** sends the command file's instructions, with
  `$ARGUMENTS` and `$1`…`$9` filled in from what you typed.
- **`/steering-name text`** adds that steering file to the message, like a
  `#steering-name` reference, then sends your text.
- **`/context-gatherer request`** asks the agent to hand the request to a
  read-only sub-agent that explores the project and reports the files and code
  that matter. Nothing is changed.
- **`/general-task-execution task`** asks the agent to hand the task to a
  general-purpose sub-agent that does it in its own context and reports back.
- **`/agent-id message`** switches the chat to that custom agent and sends the
  message to it.

When names overlap, the first match wins: a workflow run, then a custom agent,
then a plugin command or skill, then a steering file, then a sub-agent command.
The chat shows the command as you typed it.
