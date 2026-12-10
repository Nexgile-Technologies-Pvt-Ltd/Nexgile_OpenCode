# Get help

This page says how to tell us about a problem with Nexgile Code, what to send, and where to report a security or privacy concern. **Help > Get Help** opens it in the app.

## Report a problem

1. **Export the app's logs.** Choose **Help > Export Logs** (or **Settings > Output > Export logs**). The app saves a file named `nexgile-code-logs-<date>-<time>.zip` and shows it in its folder.
2. **Note what happened:** what you did, what you expected, what happened instead, and when. Add the app version (**Settings > App > About**) and your system, for example "Windows 11, x64" or "Ubuntu 24.04, arm64".
3. **Send both to the support contact:** [support@nexgile.com](mailto:support@nexgile.com).

Before you send the zip, you can open it and read it. It holds:

| In the zip | What it is |
|---|---|
| `app-logs/` | The app's main log (`main.log`, `main.old.log`) |
| `nexgile-logs/` | The Output panel's channels (`output-mcp.log`, `output-hooks.log`) and the update log (`auto-update.log`) |
| `system-info.json` | App and system versions, the update state, and your workspaces with their sources, without addresses or credentials |
| `README.txt` | What the zip holds |

Values that look like API keys, tokens and passwords are replaced with `[REDACTED]` before they go into the zip. Log lines can still name files and folders you worked with, your workspaces and sources, and parts of what the app was doing, so look through the zip if that matters to you.

If the app does not start, the logs are still on disk:

| System | The app's main log | The other logs |
|---|---|---|
| macOS | `~/Library/Logs/@nexgile/electron/` | `~/.nexgile-opencode/logs/` |
| Windows | `%APPDATA%\@nexgile\electron\logs\` | `%USERPROFILE%\.nexgile-opencode\logs\` |
| Linux | `~/.config/@nexgile/electron/logs/` | `~/.nexgile-opencode/logs/` |

## Report a security problem

Do not post a security problem in a public place. Send it to the security contact: [security@nexgile.com](mailto:security@nexgile.com). Say which version and system you used and how to reproduce the problem. We acknowledge a report within 48 hours. The security policy is published at <https://code.nexgile.com/security>.

## Privacy

The privacy policy says what the app keeps on your computer, what it sends and to whom, and how to ask about the data we hold. Open it from **Settings > App > Privacy > Privacy policy**, or at <https://code.nexgile.com/privacy>. Crash reports are off until you turn them on in the same place.

## Before you write

- [Installing Nexgile Code](./installing.md) has the supported systems and fixes for an app that does not open, updates that fail and proxy settings.
- [App settings](./app-settings.md) explains the Settings screens and how updates work.
