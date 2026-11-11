# Managed settings (MDM and Group Policy)

Organizations can set some Nexgile Code settings centrally, with an MDM configuration profile on macOS, Group Policy on Windows, or a policy file on Linux. A managed setting takes precedence over the user's own setting, and the matching control in the app is locked.

**Settings > Enterprise > Managed settings** shows the settings in force, where each one comes from, and any value that could not be used. **Check again** reads the policies again; the app also checks every 15 minutes and at start.

## The settings

| Key | Value | Effect |
|---|---|---|
| `defaultPermissionMode` | `explore`, `ask` or `execute` (also `safe`, `allow-all`, `guarded`) | The mode new chats start in. The workspace default mode is locked to it. Users can still change the mode inside a chat. |
| `allowedModels` | List of model IDs or patterns | Only these models can be used. Others are hidden from the model pickers and refused for chats, titles, summaries, subagents, the LLM tool and Auto routing. An empty list allows no model. |
| `allowedMcpServers` | List of entries | Only these MCP servers are started or connected. Others show **Blocked by your organization** and never run. An empty list allows no MCP server. |
| `teamSteering` | Markdown text, a list of texts, or a list of `{ "name", "content" }` | Team steering files the agent follows in every workspace. |
| `teamSteeringPaths` | List of folders or `.md` files | More team steering, read from disk (a network share works). Every `.md` file in a folder is used. `~`, `%VAR%` and `$VAR` are expanded. |
| `updateChannel` | `stable` or `beta` | Which releases the app updates to. The update channel setting is locked to it. |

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

## macOS (MDM)

Deploy a configuration profile with a `com.nexgile.code` payload. macOS writes it to `/Library/Managed Preferences/com.nexgile.code.plist` (device) or `/Library/Managed Preferences/<user>/com.nexgile.code.plist` (user). Device settings win over user settings, key by key.

A sample profile is in the source repository at `apps/electron/resources/policy/macos/com.nexgile.code.mobileconfig`. Lists are plist arrays; `TeamSteering` can be a dictionary of steering name to Markdown text.

## Windows (Group Policy)

Copy `NexgileCode.admx` to `%SystemRoot%\PolicyDefinitions` (or your Central Store) and `en-US\NexgileCode.adml` to the matching language folder. They are in the source repository at `apps/electron/resources/policy/windows/`. The policies appear under **Administrative Templates > Nexgile Code**, for both Computer and User configuration.

Policies are stored under `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Nexgile\NexgileCode` (computer) and `HKEY_CURRENT_USER\SOFTWARE\Policies\Nexgile\NexgileCode` (user). Computer policies win over user policies, key by key. Intune or a script can write the same values directly:

| Value | Type |
|---|---|
| `DefaultPermissionMode`, `UpdateChannel` | `REG_SZ` |
| `AllowedModels`, `AllowedMcpServers`, `TeamSteeringPaths` | a subkey of that name with values `1`, `2`, ... (`REG_SZ` or `REG_EXPAND_SZ`), or a `REG_MULTI_SZ` value |
| `TeamSteering` | a subkey whose value names are the steering names and whose values are the Markdown text, or a `REG_SZ` / `REG_MULTI_SZ` value |

## Linux

Put the settings in `/etc/nexgile/managed-settings.json`, owned by root and not writable by users:

```json
{
  "defaultPermissionMode": "ask",
  "allowedModels": ["claude-sonnet-*", "claude-haiku-*"],
  "allowedMcpServers": ["github", "url:https://mcp.example.com/*"],
  "teamSteering": [{ "name": "security", "content": "Never commit secrets." }],
  "teamSteeringPaths": ["/etc/nexgile/steering"],
  "updateChannel": "stable"
}
```

A sample is at `apps/electron/resources/policy/linux/managed-settings.json` in the source repository.

## Trying a policy out

The environment variable `NEXGILE_MANAGED_SETTINGS_FILE` names one more JSON policy file, on any platform. It has the lowest precedence: it only fills keys that the platform policies leave unset, so it cannot be used to get around them.

## Problems

A value that cannot be used (an unknown permission mode, a list that is not a list, invalid JSON) is skipped and listed under **Problem** on the Enterprise page; the other keys still apply. The app log records the settings it loaded and any problems.
