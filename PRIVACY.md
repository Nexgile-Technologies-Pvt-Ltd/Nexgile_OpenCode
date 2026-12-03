# Nexgile Code Privacy Policy

Last updated: 3 December 2026

This policy explains what data the Nexgile Code desktop app ("the app"), published by Nexgile Technologies Pvt Ltd ("Nexgile", "we"), handles, what leaves your computer, and the choices you have. It covers the desktop app for macOS, Windows and Linux. Nexgile's hosted products, Cloud and Specs, have their own privacy notice, at `/legal/privacy` in their web app. It is published at [code.nexgile.com/privacy](https://code.nexgile.com/privacy), and the app shows the same text from **Settings > App > Privacy**.

## The short version

- Your workspaces, chats, files, sources and settings stay on your computer, in `~/.nexgile-opencode/` and the app's data folder.
- Your API keys and sign-in tokens are stored encrypted on your computer, with the key kept in your OS keychain (macOS Keychain, Windows DPAPI, or the Linux Secret Service) when one is available.
- The app talks to the AI provider **you** choose. Your prompts and the files you share with the agent go to that provider, under that provider's terms.
- Crash reports are **off** until you turn them on. Apart from them, the app contacts Nexgile only to check for updates (and to load the online help pages you open).
- Two requests go to Google that you did not choose: the app's fonts and, on Linux and Windows, a spell check dictionary. See [Requests to Google](#requests-to-google).
- Nexgile does not sell data, show ads, or run analytics in the app.

## Data stored on your computer

| Data | Where | Notes |
|---|---|---|
| Workspaces, sessions (chat history), skills, sources, automations | `~/.nexgile-opencode/` (or `NEXGILE_CONFIG_DIR`) | Plain files you can read, back up or delete |
| Your crash report choice and, while crash reports are on, the crash report ID | `~/.nexgile-opencode/config.json` | The ID is random (see [Crash reports](#crash-reports-opt-in)) |
| API keys, OAuth tokens, source credentials | `~/.nexgile-opencode/credentials.enc` | Encrypted on disk. The key is held by the OS keychain when available; otherwise a machine-bound key is used. Settings > App > Privacy shows which. |
| Built-in browser cookies, window state, the update check's random ID, the spell check dictionary | The OS app-data folder for `@nexgile/electron` | |
| The app's log: `main.log`, up to 5 MB, and the one before it, `main.old.log` | The `logs` folder of the OS app-data folder (`~/Library/Logs/@nexgile/electron` on macOS) | What the app did and when, with the paths of the files and folders it worked on (so your home folder and user name), the names of the tools the agent ran and the errors it met. It stays on your computer unless you send it to us yourself: **Export logs** (Settings and the Help menu) replaces anything that looks like a key or token with `[REDACTED]` first. |

Deleting these folders removes the data. On Windows, uninstalling the app also deletes the OS app-data folder (cookies, window state and logs), but not `~/.nexgile-opencode`. On macOS and Linux, uninstalling deletes neither.

## Data sent to third parties you choose

The app is a client for AI models and tools that you connect:

- **AI providers** (for example Anthropic, OpenAI, Google, DeepSeek, OpenRouter, GitHub Copilot or a local model). Your messages, the agent's tool results and any files or screenshots the agent reads are sent to the provider you configured, so it can answer. Nexgile is not a party to that exchange and does not see it. The provider's own privacy policy applies.
- **Sources and MCP servers** you add (for example GitHub, Slack, Google or a custom API). The agent sends requests to them on your behalf, using the credentials you gave.
- **Websites** the built-in browser or the agent opens.

## Requests to Google

Electron, the framework the app is built on, and the app's windows make two requests to Google that you do not choose. Neither carries your work, your settings or an ID of your installation; Google sees your IP address, as any web server does.

- **Fonts.** The app's windows load the Inter and JetBrains Mono fonts from Google Fonts (`fonts.googleapis.com` and `fonts.gstatic.com`), unless they are already cached.
- **Spell check dictionary.** On Linux and Windows, Electron downloads the spell check dictionary for your language from Google's servers (`redirector.gvt1.com`) into the `Dictionaries` folder of the OS app-data folder, when it does not have it yet. macOS uses its own spell checker.

## Crash reports (opt-in)

When you turn crash reports on, the app sends error reports to Nexgile's own [Sentry](https://sentry.io) project so we can find and fix bugs. You are asked once, the first time you open the app, and you can change your answer at any time in **Settings > App > Privacy**. Until you say yes, no crash report, error event, native crash dump or usage session leaves your computer, and reports captured while crash reports were off are discarded rather than sent later.

A crash report can contain:

- the error message and stack trace;
- the app version, operating system, CPU architecture and Electron version;
- recent app log lines and UI events ("breadcrumbs") leading up to the error;
- for native crashes, a minidump of the crashed process;
- the app's edition and update channel, how it was installed on Linux (deb, rpm, pacman or AppImage), and the kind of AI connection you use by default (its provider type and model; the model of a custom endpoint is sent only as "custom", because its name could name your company's deployment);
- a random crash report ID. It is made when you turn crash reports on, is not derived from your computer, name or email, and is shown under the switch in **Settings > App > Privacy**. Turning crash reports off deletes it; turning them on again makes a new one.

While crash reports are on, the app also tells Sentry when a session of the app starts and ends and whether it crashed (release health), so we can see how often a version crashes. These go through the same switch.

Before a report is sent, the app removes authorization headers, cookies, API keys, tokens and passwords that it can recognise, replaces your home folder with `~` and your user name with `<user>` wherever they appear, removes the text of prompts and messages it finds in the report's extra data, and leaves out your computer's name. Error messages and log lines can still contain fragments of what you were doing, such as the name of a file in a project or part of a prompt. We use crash reports only to diagnose and fix problems. Sentry (Functional Software, Inc.) processes them for us as a data processor, in its United States data region. We keep crash reports for up to 90 days. Uninstalling the app deletes nothing in Sentry; see [Your rights](#your-rights) to have reports deleted.

Builds that were compiled without a Nexgile Sentry key (for example builds from source) cannot send crash reports at all, whatever the setting.

## Updates

The app checks [code.nexgile.com/releases](https://code.nexgile.com/releases/) for a new version when it starts and when you press **Settings > App > Check Now**, and reads the list of published versions there (for **Install a different version**) each time you open **Settings > App**. Each check is a download request: the host sees your IP address, as any web server does, and the request names the app version, operating system and architecture. It also carries an `x-user-staging-id` header: a random ID that electron-updater, the update library, makes once per installation (in the app-data folder) so that a release can be offered to a random share of installations first. A check sends nothing about your work. The host keeps its access logs (IP addresses and user agents) only as long as its provider's retention, which our release documentation records.

The check also sends a random identifier that the app creates once (the file `.updaterId` in the app's data folder, sent as the `x-user-staging-id` request header). It decides whether your install is among the share of installs a new version is offered to first. It is not linked to you, your account or your work, and deleting the file makes the app create a new one.

When crash reports are on, a failed update check, download or install is reported too, with the stage it failed at and the version being fetched. Web addresses in it lose their query strings and your home folder and user name are removed first.

## Children

The app is not directed at children under 16.

## Your rights

You can turn crash reports off at any time. To ask what crash report data we hold about your installation, or to have it deleted, write to [privacy@nexgile.com](mailto:privacy@nexgile.com) with the **Crash report ID** from Settings > App > Privacy (copy it before you turn crash reports off, which deletes it). We find that installation's reports by the ID, delete them and tell you when it is done. Please do not post personal data in a public issue.

## Changes to this policy

We will update the "Last updated" date above and describe material changes in the release notes.

## Contact

Nexgile Technologies Pvt Ltd: [privacy@nexgile.com](mailto:privacy@nexgile.com). To report a security problem, see the [security policy](https://code.nexgile.com/security) or write to [security@nexgile.com](mailto:security@nexgile.com).
