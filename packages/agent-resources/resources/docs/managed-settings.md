# Managed settings (MDM and Group Policy)

Organizations can set some Nexgile Code settings centrally, with an MDM configuration profile on macOS, Group Policy on Windows, or a policy file on Linux. A managed setting takes precedence over the user's own setting, and the matching control in the app is locked.

**Settings > Enterprise > Managed settings** shows the settings in force, where each one comes from, and any value that could not be used. **Check again** reads the policies again; the app also checks every 15 minutes and at start.

## The settings

| Key | Value | Effect |
|---|---|---|
| `defaultPermissionMode` | `ask` (Manual), `accept-edits` (Edit automatically), `safe` (Plan), `guarded` (Auto) or `allow-all` (Bypass permissions) | The permission level new chats start in. The workspace default is locked to it. Users can still change the level inside a chat. |
| `allowBypassPermissions` | `true` or `false` | `false`: nothing runs with **Bypass permissions** ([Permissions](./permissions.md)). The level is gone from every picker and from Shift+Tab, and what asks for it (a saved chat, a project, an automation, a task, an agent, `defaultPermissionMode` itself) gets **Auto**, where a reviewer model checks each action that reaches outside the chat's folders. Chats that run with it when the policy arrives change to Auto at once. Without the key, or with `true`, everybody can choose the level. |
| `allowCloudFolders` | `true` or `false` | `false`: nobody can let the cloud use a folder of this computer ([Your own computer](./cloud-workspaces.md#a-folder-of-your-own-computer)). What is open when the policy arrives is closed at once. Without the key, or with `true`, the setting of the organisation in Nexgile Cloud decides. |
| `highestPermissionMode` | `safe` (Plan), `ask` (Manual), `accept-edits` (Edit automatically) or `guarded` (Auto) | Nothing runs at a higher [permission level](./permissions.md). The levels above it are gone from every picker, and what asks for one of them (a saved chat, a project, an automation, a task, `defaultPermissionMode` itself) runs at this one. |
| `allowedModels` | List of model IDs or patterns | Only these models can be used. Others are hidden from the model pickers and refused for chats, titles, summaries, subagents, the LLM tool and Auto routing. An empty list allows no model. |
| `allowedMcpServers` | List of entries | Only these MCP servers are started or connected. Others show **Blocked by your organisation** and never run. An empty list allows no MCP server. |
| `teamSteering` | Markdown text, a list of texts, or a list of `{ "name", "content" }` | Team steering files the agent follows in every workspace. |
| `teamSteeringPaths` | List of folders or `.md` files | More team steering, read from disk (a network share works). Every `.md` file in a folder is used. `~`, `%VAR%` and `$VAR` are expanded. |
| `updateChannel` | `stable` or `beta` | Which releases the app updates to. The update channel setting is locked to it. |
| `appUpdates` | `automatic` or `off` | `off`: the app never updates itself. It does not look for a new version, downloads none and installs none, and **Settings > App > About** says that your organisation installs new versions. Set it where you roll out each version yourself, with Intune, Configuration Manager, Jamf or a package repository ([Rolling out versions yourself](#rolling-out-versions-yourself)). `automatic` is how the app works without the key. |
| `artifacts` | An object of artifact settings (see [Artifacts](#artifacts)) | Whether the agent makes artifacts, which types, which export formats, how long unlinked ones are kept, and more. |

A key that is not set leaves the user's own setting in force. Key names ignore case, so `AllowedModels` (plist and registry style) and `allowedModels` (JSON) are the same key.

### Patterns

Model and MCP entries are matched against the whole value, ignoring case. `*` matches any run of characters and `?` one character. `claude-sonnet-*` allows every Sonnet model; `deepseek-chat` allows exactly that model. A model ID with the `pi/` prefix also matches the entry without it. The **Auto** model is allowed while at least one model is, and then only picks allowed models.

An MCP entry is matched against the source's name, its folder name (slug), the server URL (with or without a trailing slash) and the command line of a local server. Put `name:`, `url:` or `command:` in front to match one field only:

```
github
url:https://mcp.example.com/*
command:npx -y @modelcontextprotocol/server-github
```

### Team steering

Team steering works like the steering files in a project's `.nexgile/steering/` folder: the text can start with front matter (`inclusion: always`, `fileMatch`, `manual` or `auto`). It shows in the steering panel under **Team**, is read-only there, and wins over a workspace or global steering file with the same name (that file is marked **Overridden**).

### Artifacts

`artifacts` holds these keys; each one set wins over the user's own setting and shows locked in **Settings > Creations** with **Set by your organisation**. A key left out keeps the user's choice (or the default in the last column).

| Key | Value | Effect | Unset |
|---|---|---|---|
| `enabled` | `true` or `false` | `false`: no surface makes or changes an artifact. No artifact or page tool is offered to any chat, project chat, thread or scheduled run, the prompt says artifacts are unavailable (so the agent never promises one), **Save as artifact** is hidden, and the Artifacts gallery shows what exists read-only under a banner (open, export and delete still work). | The user's switch |
| `autoCreate` | `true` or `false` | Whether the agent makes an artifact unasked when one is clearly better than text. Wins over a project's own choice. | The user's switch |
| `allowedTypes` | List of types: `doc`, `code`, `html`, `svg`, `mermaid`, `slides`, `design`, `sheet`, `data`, `whiteboard` | Only these types can be made or changed; the agent is told which. | Every type |
| `export.enabled` | `true` or `false` | `false` hides every export and download of an artifact, and `export_artifact` refuses. | `true` |
| `export.formats` | List of formats: `md`, `pdf`, `docx`, `html`, `svg`, `png`, `mmd`, `pptx`, `xlsx`, `csv`, or a code file's extension (`py`, `ts`…), such as `["pdf"]` | Only these formats appear in the Export menus (the viewer, cards, the gallery and a type's own toolbar) and the agent's `export_artifact`. **Download** counts as its file's format (`md`, `html`, `json`…). | Every format |
| `publishToClaude` | `true` or `false` | `false` hides **Publish to claude.ai** on pages and refuses it. | `true` |
| `renderCheck` | `true` or `false` | Whether each new version of a visual artifact the agent writes is drawn (390 and 1280 px, light and dark, with no network) and checked before the agent replies. `false`: versions are saved without it and the agent is told "not checked". | The user's switch (on) |
| `capabilities` | List of page capabilities (`artifact`, `downloads`, `db`, `files`), or `true` / `false` | The page capabilities a page may be granted. Others are refused before anyone is asked, and the page's **Permissions** shows them as turned off. A user can still turn all of them off. | Every capability |
| `retentionDays` | Whole number, 1 to 3650 | Artifacts not changed for this many days are removed, unless something still links them: a chat card in a chat that still exists, a thread report of a thread that still exists, a project that still exists (its Library), the chat or thread that owns it, or a pin. | Kept until deleted |

`export` can be nested (`"export": { "formats": ["pdf"] }`) or written flat (`"export.formats"`). Plist and registry style names (`Enabled`, `RetentionDays`) work too. A value that cannot be used is left out and named under **Problems**; the other keys apply.

### Rolling out versions yourself

Without a policy the app looks for a new version when it starts, downloads it in the background and installs it when the user restarts or quits. With `appUpdates` set to `off` it stays on the version you installed until you install another one over it.

- Install a new version with the installer of the platform (see [Installing Nexgile Code](./installing.md)). It replaces the app and leaves settings, chats and policies as they are.
- Updates then also arrive only when you install them, security fixes included. Follow the release notes, and keep the time between a release and your own rollout short.
- A policy that arrives while the app runs takes effect within 15 minutes: a version that was already downloaded is deleted and no longer offered. On macOS, a version whose download had finished before that is still put in place at the next quit.

## macOS (MDM)

Deploy a configuration profile with a `com.nexgile.code` payload. macOS writes it to `/Library/Managed Preferences/com.nexgile.code.plist` (device) or `/Library/Managed Preferences/<user>/com.nexgile.code.plist` (user). Device settings win over user settings, key by key.

A sample profile is in the source repository at `packages/agent-resources/resources/policy/macos/com.nexgile.code.mobileconfig`. Lists are plist arrays; `TeamSteering` can be a dictionary of steering name to Markdown text.

## Windows (Group Policy)

Copy `NexgileCode.admx` to `%SystemRoot%\PolicyDefinitions` (or your Central Store) and `en-US\NexgileCode.adml` to the matching language folder. They are in the source repository at `packages/agent-resources/resources/policy/windows/`. The policies appear under **Administrative Templates > Nexgile Code**, for both Computer and User configuration.

Policies are stored under `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Nexgile\NexgileCode` (computer) and `HKEY_CURRENT_USER\SOFTWARE\Policies\Nexgile\NexgileCode` (user). Computer policies win over user policies, key by key. Intune or a script can write the same values directly:

| Value | Type |
|---|---|
| `DefaultPermissionMode`, `UpdateChannel` | `REG_SZ` |
| `AllowBypassPermissions`, `AllowCloudFolders` | `REG_DWORD` (0 or 1), or `REG_SZ` (`true` or `false`) |
| `AppUpdates` | `REG_SZ` (`automatic` or `off`), or `REG_DWORD` (1 or 0) |
| `AllowedModels`, `AllowedMcpServers`, `TeamSteeringPaths` | a subkey of that name with values `1`, `2`, ... (`REG_SZ` or `REG_EXPAND_SZ`), or a `REG_MULTI_SZ` value |
| `TeamSteering` | a subkey whose value names are the steering names and whose values are the Markdown text, or a `REG_SZ` / `REG_MULTI_SZ` value |
| `Artifacts` | a subkey whose values are the [artifact keys](#artifacts) (`Enabled` and `ExportEnabled` as `REG_DWORD` 0 or 1, `RetentionDays` as `REG_DWORD`, lists as a `REG_SZ` with commas or a JSON array), or values named `artifacts.<key>` beside the others |

## Linux

Put the settings in `/etc/nexgile/managed-settings.json`, owned by root and not writable by users:

```json
{
  "defaultPermissionMode": "ask",
  "allowedModels": ["claude-sonnet-*", "claude-haiku-*"],
  "allowedMcpServers": ["github", "url:https://mcp.example.com/*"],
  "teamSteering": [{ "name": "security", "content": "Never commit secrets." }],
  "teamSteeringPaths": ["/etc/nexgile/steering"],
  "updateChannel": "stable",
  "artifacts": { "export": { "formats": ["pdf"] }, "retentionDays": 90 }
}
```

A sample is at `packages/agent-resources/resources/policy/linux/managed-settings.json` in the source repository.

## Trying a policy out

The environment variable `NEXGILE_MANAGED_SETTINGS_FILE` names one more JSON policy file, on any platform. It has the lowest precedence: it only fills keys that the platform policies leave unset, so it cannot be used to get around them.

## Problems

A value that cannot be used (an unknown permission mode, a list that is not a list, invalid JSON) is skipped and listed under **Problem** on the Enterprise page; the other keys still apply. A key this version does not know, such as a misspelled `allowedModel`, has no effect and is listed there too. Notes for the reader (`$schema`, keys that begin with `_`) and a profile's `Payload…` fields are left alone. The app log records the settings it loaded and any problems.
