# App Settings and Preferences

App-wide settings live in `~/.nexgile-opencode/config.json`. Personal preferences live in `~/.nexgile-opencode/preferences.json`. Both are edited from **Settings**; edit the files directly only when the app is closed or when asked by the agent.

## config.json

| Field | Meaning |
|---|---|
| `llmConnections` | Configuration profiles: model providers (Anthropic, OpenAI-compatible, local models and others) with their models and model settings (`modelSettings.reasoningEffort` sets the thinking level new sessions start with; `credentialsFrom` marks a profile that uses another profile's sign-in). Settings → AI shows a ChatGPT sign-in's Codex usage limits (used % and reset time per window) and the remaining balance of OpenRouter and Requesty profiles under their rows |
| `defaultLlmConnection` | Slug of the connection new sessions use |
| `defaultThinkingLevel` | Default thinking level for new sessions |
| `workspaces`, `activeWorkspaceId` | Workspace list and the one shown on launch (see [Workspaces](./workspaces.md)) |
| `notificationsEnabled` | Desktop notifications, the master switch (default `true`) |
| `feedbackUrl` | Where **Send feedback** posts feedback as JSON. The `NEXGILE_FEEDBACK_URL` environment variable overrides it. Unset: feedback is only saved under `feedback/user/` in the config folder |
| `notificationTypes` | Each notification type on or off: `needsInput` (a permission, sign-in or plan is waiting on you), `success` (a task finished), `failure` (a task stopped on an error). Each defaults to `true` |
| `colorTheme` | Preset theme ID (default `default`, see [Themes](./themes.md)) |
| `dismissedUpdateVersion` | Update version you chose to skip |
| `updateHoldVersion` | Set after you install an earlier version: the release the app won't update back to on its own. Cleared by **Check Now** or when a newer release comes out |
| `crashReporting` | Settings → App → Privacy → **Send crash reports**: `consent` (`granted` or `denied`; absent until you answer the question at first launch) and, only while it is `granted`, `installId`: the random **Crash report ID** reports carry, shown under the switch. Turning reports off deletes it. See the [privacy policy](https://code.nexgile.com/privacy) |
| `autoCapitalisation` | Capitalize the first letter as you type (default `true`) |
| `sendMessageKey` | `enter` or `cmd-enter` |
| `spellCheck` | Spell check in the composer (default `false`) |
| `keepAwakeWhileRunning` | Keep the screen awake while sessions run (default `false`) |
| `richToolDescriptions` | Add intent and action names to tool calls (default `true`) |
| `browserToolEnabled` | Settings → Browser → Let the agent use a browser: off, no session gets `browser_tool` (default `true`) |
| `browserSettings` | Settings → Browser switches, each default `true`: `useSystemChrome` (the agent may use your Chrome through the extension; off, always the built-in browser), `checkUiChanges` (Coding mode checks pages it changed; off, Coding mode gets no `browser_tool`), `showActions` (pointer, click ripple and target outline, with a short pause per action), `window` (a session may move to its own window with **Open window** in the Browser panel; the panel then lists it as "In a browser window" with **Show window** and **Bring back**, and the window's menu has **Bring back** and **Close Window Entirely**; cookies and sign-ins move with it), `inlinePanel` (the agent's sessions open in the Browser panel; off, in their own window) |
| `browserProjectApprovals` | Approved `.nexgile/browser.json` files: folder and content hash. A changed file is not used until approved again |
| `extendedPromptCache` | One-hour prompt cache instead of five minutes (default `false`) |
| `enable1MContext` | 1M-token context for supported models (default `false`) |
| `autoCompactWindow` | Compact the conversation at this many tokens |
| `networkProxy` | HTTP(S) proxy for the app and its agents |
| `browserSitePolicy` | Built-in browser site access: `allowList` (when not empty, only these sites open) and `blockList` (never open; wins over the allow-list). Entries like `example.com` (and subdomains), `*.example.com`, `example.com/docs`, `https://example.com/docs`; `#` starts a comment. Applies to the user and the agent |
| `mcpApprovedEnvVars` | Variables that `${NAME}` references in MCP source config may expand. Absent means the default list (non-secret ones such as `HOME`, `USER`, `PATH`, `TMPDIR`, `APPDATA`); `PREFIX_*` approves a prefix. Other references are passed on as written and the source shows a warning |
| `gitBashPath` | Windows only: path to Git Bash `bash.exe` |

### Settings screens

| Screen | What it changes |
|---|---|
| **App** | Notifications (and each type: needs your input, task finished, task failed), keep awake, software updates, privacy (crash reports and the crash report ID, the privacy policy) |
| **AI** | Connections, default model, thinking level, context and caching |
| **Appearance** | Theme, font, zoom, tool icons |
| **Browser** | The agent's browser switches, built-in or Chrome, test accounts, saved sign-ins, Sites (allow-list and block-list for the built-in browser, and the project's `.nexgile/browser.json` and its approval), cookie import |
| **Input** | Send key, spell check, auto-capitalization |
| **Workspace** | The current workspace's defaults |
| **Permissions** | Permission rules, MCP config variables (the approved list for `${NAME}` in MCP source config) |
| **Labels** | Labels and auto-apply rules |
| **Editor** | The code editor and the terminal, import from VS Code, language servers (see [below](#code-editor-and-language-servers)) |
| **Shortcuts** | Keyboard shortcuts |
| **Preferences** | The fields in `preferences.json` |

## Code editor and language servers

`~/.nexgile-opencode/editor-settings.json` holds the code editor's and the terminal's settings, with VS Code's setting names. Settings → Editor changes the common ones and opens the file (**Open file**). Edits to the file apply right away.

Errors, **Go to Definition**, uses and renames in the code editor come from language servers. TypeScript and JavaScript need no setup, and Python needs only Pyright on the computer (`pip install pyright`). For any other language, install its language server and name it in the file. For C#, for example, run `dotnet tool install --global csharp-ls`, then:

```json
{
  "languageServers.servers": [
    { "command": "csharp-ls", "args": ["server", "--stdio"], "languages": ["csharp"], "extensions": [".cs"] }
  ]
}
```

| Field | Meaning |
|---|---|
| `command` | The program, found on `PATH`, or its full path. It speaks the Language Server Protocol over its input and output |
| `args`, `env` | Its arguments and environment variables |
| `languages`, `extensions` | The files it serves: the editor's language (`csharp`, `go`, `rust`, `java`, `php`, `ruby`…) or the end of the name (`.cs`). One of the two is needed |
| `id`, `name` | `name` is shown in the Problems panel. An `id` of `typescript` or `python` replaces the app's own server |
| `initializationOptions`, `settings` | What the server's documentation asks for |

The Problems panel says which servers run, why one did not start, and when none checks the open file. Many servers read a project's packages only at their start: after `dotnet restore` or a similar command, press **Restart** beside the servers' names there. `"languageServers.enabled": false` turns them all off.

## Updates

Nexgile Code updates only from Nexgile's release server, `https://code.nexgile.com/releases`. **Settings > App > About** has:

- **Check Now**: looks for a newer release, downloads it, and shows **Restart to Update**. The app also checks once at launch and downloads a newer release in the background.
- **Update channel**: **Stable** gets tested releases, **Beta** gets new features first, including release candidates. An organisation can set it for everyone with the `updateChannel` managed setting ([Managed settings](./managed-settings.md)); the setting then shows the channel and cannot be changed.
- **Install a different version**: lists every published release (from `releases/versions.json`). Pick one and click **Install**; when it has downloaded, click **Restart to Update** to switch to it. After you go back to an earlier release, the app stays on it: the launch check won't reinstall the release you left. A newer release than that one, or a click on **Check Now**, updates as usual.

Where your organisation installs new versions itself (the `appUpdates` managed setting is `off`), one line in **About** says so in place of these controls, and the app never contacts the release server.

Updates keep the way the app was installed (AppImage, `.deb`, `.rpm` or `.pacman` package; per-user or all-users on Windows); see [Installing](./installing.md), which also says how to uninstall the app and remove its data. **Install and download** opens that guide and the download page.

To install a specific release from the command line:

```bash
curl -fsSL https://code.nexgile.com/install-app.sh | bash -s -- 0.15.7       # macOS, Linux
```

```powershell
$env:NEXGILE_VERSION = "0.15.7"; irm https://code.nexgile.com/install-app.ps1 | iex   # Windows
```

## Preferences

`~/.nexgile-opencode/preferences.json` holds details that help the agent personalize its answers:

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

## Send feedback

The speech-bubble button at the bottom of the sidebar (also **More › Send feedback**) opens a short form: pick **Something's wrong**, **Idea** or **Other**, write your feedback, and choose whether to include diagnostics (app version, operating system and the open chat's ID, never the chat's content). Each piece of feedback is saved as a JSON file under `feedback/user/` in the config folder. When a feedback endpoint is set (`feedbackUrl` above, or `NEXGILE_FEEDBACK_URL`), it is also sent there as a JSON `POST`; if sending fails, the saved copy stays and the app says why.
