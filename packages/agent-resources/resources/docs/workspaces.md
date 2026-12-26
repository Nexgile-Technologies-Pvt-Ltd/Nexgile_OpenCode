# Workspaces

A workspace is a separate setup for one context, such as personal projects or a client. Each workspace has its own sources, skills, statuses, labels, automations and session history. Switching workspace switches all of them.

## Creating and switching

- Use the workspace switcher in the sidebar footer to switch, create or rename workspaces.
- Each window shows one workspace. **File > New Window** opens another window, which can show a different workspace.
- The workspace list and the active workspace are stored in `~/.nexgile-opencode/config.json` (`workspaces`, `activeWorkspaceId`).

## Folder layout

Each workspace keeps its data in one folder, by default `~/.nexgile-opencode/workspaces/<name>/.nexgile/`. A workspace made in a folder of the person's own has it in that folder (`<folder>/.nexgile/`), and one from an older version has the files directly in its folder, without `.nexgile`. In a chat, the workspace folder is the part of `plansFolderPath` in `<session_state>` before `/sessions/`.

| Path | Contents |
|---|---|
| `config.json` | Workspace settings (see below) |
| `sources/<slug>/` | One folder per source: `config.json`, `guide.md`, `permissions.json` |
| `skills/<slug>/SKILL.md` | Workspace skills |
| `sessions/<id>/` | Session transcripts and attachments |
| `statuses/config.json` | Status definitions (see [Statuses](./statuses.md)) |
| `labels/config.json` | Label definitions (see [Labels](./labels.md)) |
| `automations.json` | Automations (see [Automations](./automations.md)) |
| `permissions.json` | Workspace-wide permission rules (see [Permissions](./permissions.md)) |

## Workspace config.json

```json
{
  "id": "ws_…",
  "name": "Acme",
  "slug": "acme",
  "defaults": {
    "defaultLlmConnection": "anthropic",
    "permissionMode": "ask",
    "cyclablePermissionModes": ["safe", "ask", "allow-all"],
    "workingDirectory": "/Users/me/code/acme",
    "thinkingLevel": "medium",
    "codingMode": false,
    "enabledSourceSlugs": ["github", "linear"],
    "colorTheme": "nord"
  },
  "localMcpServers": { "enabled": true },
  "chatStarters": [{ "label": "Triage new issues", "prompt": "Triage the issues opened today" }]
}
```

| Field | Meaning |
|---|---|
| `defaults.defaultLlmConnection` | Connection new sessions use in this workspace (overrides the app default) |
| `defaults.permissionMode` | Starting permission mode: `ask` (Manual), `accept-edits` (Edit automatically), `safe` (Plan), `guarded` (Auto) or `allow-all` (Bypass permissions) |
| `defaults.cyclablePermissionModes` | Modes that Shift+Tab cycles through (at least two) |
| `defaults.workingDirectory` | Folder new sessions start in |
| `defaults.thinkingLevel` | Default thinking level for new sessions |
| `defaults.codingMode` | Start new sessions in coding mode |
| `defaults.enabledSourceSlugs` | Sources switched on for new sessions |
| `defaults.colorTheme` | Theme for this workspace; unset inherits the app theme |
| `localMcpServers.enabled` | Allow stdio MCP servers (`NEXGILE_LOCAL_MCP_ENABLED` overrides it) |
| `chatStarters` | Up to three prompt chips on the new-session screen |

Most of these can also be changed in **Settings > Workspace**.
