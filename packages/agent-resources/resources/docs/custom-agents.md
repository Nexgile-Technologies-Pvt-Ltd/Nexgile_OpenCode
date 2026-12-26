# Custom Agents Guide

A custom agent is a named profile a chat runs as. It has its own instructions,
and can set the model, the tools the agent may use, the permission mode, files
added to its context, MCP sources to turn on, hooks, and a welcome message.
Pick one from the **Agent** chip in the composer, or type `/<agent-id>` in a
chat.

## Where agent files live

| Group in the picker | Location | Available in |
|---------------------|----------|--------------|
| Built-in | shipped with the app (Default, Spec, Bug Fix) | every workspace |
| User | `~/.nexgile-opencode/agents/<id>.md` or `<id>.json` | every workspace |
| Workspace | `<project root>/.nexgile/agents/<id>.md` or `<id>.json` | chats working in that project |

The **project root** is the chat's working directory; without one, the
workspace's default working directory; without that, the workspace folder.

The agent's **id** is the file name without its extension. Use lowercase
letters, digits, `-` and `_` (for example `code-reviewer.md`). The id is also
the agent's `/code-reviewer` command. Ids of built-in agents (`default`,
`spec`, `bugfix`, `quick-spec`) cannot be used.

A workspace agent hides a user agent with the same id. Workspace agents load
only once the project folder is trusted (see [Permissions](./permissions.md));
until then the picker says why they are missing.

Files are read when they are used, so edits apply on the next message without a
restart.

## Markdown format

```markdown
---
name: Code reviewer
description: Reviews changes for bugs
icon: "🔍"
model: claude-sonnet-5-6
tools: [read, shell, "@github"]
permissions:
  mode: ask
  allow: [read]
  deny: [write]
resources: ["file://CONTRIBUTING.md", "docs/review/*.md"]
mcpServers: [github]
welcomeMessage: Name a branch or paste a diff to review.
hooks:
  - { trigger: promptSubmit, action: { type: shell, command: "git status --short" } }
---
You are a meticulous code reviewer. Point out bugs first, then risky changes,
then style. Suggest a test for every bug.
```

The body after the front matter is the agent's instructions.

## JSON format

The same fields, with the instructions in `prompt`: a string, or
`file://relative/path.md` read next to the JSON file. Kiro's field names are
accepted too: `allowedTools` for `permissions.allow` and `permissionMode` for
`permissions.mode`.

```json
{
  "name": "Code reviewer",
  "description": "Reviews changes for bugs",
  "prompt": "file://reviewer-prompt.md",
  "tools": ["read", "shell"],
  "permissions": { "mode": "ask", "deny": ["shell"] },
  "welcomeMessage": "Name a branch or paste a diff to review."
}
```

## Fields

| Field | Effect while the agent is selected |
|-------|-------------------------------------|
| `name`, `description`, `icon` | How the agent shows in the picker and the `/` menu (`icon` is an emoji). |
| instructions (body or `prompt`) | Added to the agent's context on every message. |
| `model` | The chat switches to this model when the agent is selected. |
| `tools` | Only these tools can run; other tool calls are blocked with a reason. Without `tools`, every tool can. The app's own tools (plans, tasks, sub-sessions) stay available. |
| `permissions.mode` | The chat switches to this permission level: `ask` (Manual), `accept-edits` (Edit automatically), `safe` (Plan), `guarded` (Auto) or `allow-all` (Bypass permissions). |
| `permissions.allow` | These tools run without an approval prompt in Manual and Edit automatically (an admin prompt still asks). |
| `permissions.deny` | These tools are always blocked. Deny wins over `tools` and `allow`. |
| `resources` | Files added to the agent's context: `file://path`, a path, or a glob, relative to the project root (or absolute, or `~/…`). Up to 25 files and 200 KB in all. |
| `mcpServers` | Source slugs turned on for the chat when the agent is selected. |
| `hooks` | Hooks that run only while the agent is selected: each has a `trigger` (the trigger names of [Hooks](./hooks.md), "The form's triggers"), an optional `matcher`, and a `command` or an `action` (`{ "type": "shell", "command" }` or `{ "type": "agent", "prompt" }`). |
| `welcomeMessage` | Shown in an empty chat that runs as the agent. |

Tool patterns are the categories `read`, `write`, `shell`, `web` and `spec`;
`@mcp` (every source tool), `@builtin` (every tool that is not a source's),
`@<server>` (one source's tools) or `@<server>/<tool>`; `*` for everything; or a
tool name such as `Bash` or `mcp__github__create_issue`, where `*` matches any
characters.

## Choosing an agent

- **Agent chip:** the picker lists Built-in, User and Workspace agents. Choosing
  one applies from the next message. The star on a row makes that agent the
  default for new chats in the workspace (saved as `defaults.agentId` in the
  workspace's `config.json`). **New agent…** writes a file from a template that
  lists every field, and selects the new agent.
- **`/agent-id`:** typing `/` lists the custom agents under **Agents**. Sending
  `/code-reviewer` on its own switches the chat to that agent. Sending
  `/code-reviewer check the login change` switches and sends the rest to it.

## Plugin agents

Agents bundled in a plugin (see [Plugins](./plugins.md)) are sub-agents the main
agent can delegate to. They are not listed in the Agent picker. A custom agent is
what the chat itself runs as.

## Creating an agent as the agent

When the user asks for a custom agent, write `.nexgile/agents/<id>.md` (or
`~/.nexgile-opencode/agents/<id>.md` for every workspace) with the front matter above, and
keep the instructions short and specific. Tell the user to pick it from the Agent
chip or type `/<id>`.
