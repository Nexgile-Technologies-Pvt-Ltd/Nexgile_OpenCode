# App Settings and Preferences

App-wide settings live in `~/.nexgile/config.json`. Personal preferences live in `~/.nexgile/preferences.json`. Both are edited from **Settings**; edit the files directly only when the app is closed or when asked by the agent.

## config.json

| Field | Meaning |
|---|---|
| `llmConnections` | Configured model providers (Anthropic, OpenAI-compatible, local models and others) |
| `defaultLlmConnection` | Slug of the connection new sessions use |
| `defaultThinkingLevel` | Default thinking level for new sessions |
| `workspaces`, `activeWorkspaceId` | Workspace list and the one shown on launch (see [Workspaces](./workspaces.md)) |
| `notificationsEnabled` | Desktop notifications, the master switch (default `true`) |
| `notificationTypes` | Each notification type on or off: `needsInput` (a permission, sign-in or plan is waiting on you), `success` (a task finished), `failure` (a task stopped on an error). Each defaults to `true` |
| `colorTheme` | Preset theme ID (default `default`, see [Themes](./themes.md)) |
| `dismissedUpdateVersion` | Update version you chose to skip |
| `autoCapitalisation` | Capitalize the first letter as you type (default `true`) |
| `sendMessageKey` | `enter` or `cmd-enter` |
| `spellCheck` | Spell check in the composer (default `false`) |
| `keepAwakeWhileRunning` | Keep the screen awake while sessions run (default `false`) |
| `richToolDescriptions` | Add intent and action names to tool calls (default `true`) |
| `browserToolEnabled` | Built-in browser tool (default `true`) |
| `extendedPromptCache` | One-hour prompt cache instead of five minutes (default `false`) |
| `enable1MContext` | 1M-token context for supported models (default `false`) |
| `autoCompactWindow` | Compact the conversation at this many tokens |
| `networkProxy` | HTTP(S) proxy for the app and its agents |
| `gitBashPath` | Windows only: path to Git Bash `bash.exe` |

### Settings screens

| Screen | What it changes |
|---|---|
| **App** | Notifications (and each type: needs your input, task finished, task failed), keep awake, software updates |
| **AI** | Connections, default model, thinking level, context and caching |
| **Appearance** | Theme, font, zoom, tool icons |
| **Input** | Send key, spell check, auto-capitalization |
| **Workspace** | The current workspace's defaults |
| **Permissions** | Permission rules |
| **Labels** | Labels and auto-apply rules |
| **Shortcuts** | Keyboard shortcuts |
| **Preferences** | The fields in `preferences.json` |

## Preferences

`~/.nexgile/preferences.json` holds details that help the agent personalize its answers:

```json
{
  "name": "Sam",
  "timezone": "Asia/Kolkata",
  "location": { "city": "Pune", "country": "India" },
  "notes": "Prefers short answers with links.",
  "uiLanguage": "en",
  "includeCoAuthoredBy": true,
  "diffViewer": { "diffStyle": "split" },
  "defaultZoomLevel": 0
}
```

| Field | Meaning |
|---|---|
| `name` | What the agent calls you |
| `timezone` | IANA timezone used for dates and schedules |
| `location` | City, region and country |
| `notes` | Free-form notes the agent should keep in mind |
| `uiLanguage` | Language of the app interface |
| `includeCoAuthoredBy` | Add a co-author trailer to commits the agent makes |
| `diffViewer` | Diff layout (`unified` or `split`) |
| `defaultZoomLevel` | Zoom every window opens at |
