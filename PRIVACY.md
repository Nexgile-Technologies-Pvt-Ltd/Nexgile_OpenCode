# Nexgile Code Privacy Policy

Last updated: 9 November 2026

This policy explains what data the Nexgile Code desktop app ("the app"), published by Nexgile Technologies Pvt Ltd ("Nexgile", "we"), handles, what leaves your computer, and the choices you have. It covers the desktop app for macOS, Windows and Linux.

## The short version

- Your workspaces, chats, files, sources and settings stay on your computer, in `~/.nexgile-opencode/` and the app's data folder.
- Your API keys and sign-in tokens are stored encrypted on your computer, with the key kept in your OS keychain (macOS Keychain, Windows DPAPI, or the Linux Secret Service) when one is available.
- The app talks to the AI provider **you** choose. Your prompts and the files you share with the agent go to that provider, under that provider's terms.
- Crash reports are **off** until you turn them on. Apart from update checks, they are the only thing the app sends to Nexgile.
- Nexgile does not sell data, show ads, or run analytics in the app.

## Data stored on your computer

| Data | Where | Notes |
|---|---|---|
| Workspaces, sessions (chat history), skills, sources, automations | `~/.nexgile-opencode/` (or `NEXGILE_CONFIG_DIR`) | Plain files you can read, back up or delete |
| API keys, OAuth tokens, source credentials | `~/.nexgile-opencode/credentials.enc` | Encrypted on disk. The key is held by the OS keychain when available; otherwise a machine-bound key is used. Settings > App > Privacy shows which. |
| Built-in browser cookies, window state, logs | The OS app-data folder for `@nexgile/electron` | Logs stay local unless you send them to us yourself |

Deleting these folders removes the data. Uninstalling the app does not delete them automatically.

## Data sent to third parties you choose

The app is a client for AI models and tools that you connect:

- **AI providers** (for example Anthropic, OpenAI, Google, DeepSeek, OpenRouter, GitHub Copilot or a local model). Your messages, the agent's tool results and any files or screenshots the agent reads are sent to the provider you configured, so it can answer. Nexgile is not a party to that exchange and does not see it. The provider's own privacy policy applies.
- **Sources and MCP servers** you add (for example GitHub, Slack, Google or a custom API). The agent sends requests to them on your behalf, using the credentials you gave.
- **Websites** the built-in browser or the agent opens.

## Crash reports (opt-in)

When you turn crash reports on, the app sends error reports to Nexgile's own [Sentry](https://sentry.io) project so we can find and fix bugs. You are asked once, the first time you open the app, and you can change your answer at any time in **Settings > App > Privacy**. Until you say yes, no crash report, error event, native crash dump or usage session leaves your computer, and reports captured while crash reports were off are discarded rather than sent later.

A crash report can contain:

- the error message and stack trace;
- the app version, operating system, CPU architecture and Electron version;
- recent app log lines and UI events ("breadcrumbs") leading up to the error;
- for native crashes, a minidump of the crashed process;
- an anonymous machine identifier (a one-way hash, not your name or email).

Before a report is sent, the app removes authorization headers, cookies, API keys, tokens and passwords that it can recognise. Error messages and log lines can still contain fragments of what you were doing, such as a file path or part of a prompt. We use crash reports only to diagnose and fix problems. Sentry processes them for us as a data processor. We keep crash reports for up to 90 days.

Builds that were compiled without a Nexgile Sentry key (for example builds from source) cannot send crash reports at all, whatever the setting.

## Updates

The app checks its update server for new versions. The check sends the app version, operating system and architecture, as any download request does, and nothing about your work.

## Children

The app is not directed at children under 16.

## Your rights

You can turn crash reports off at any time. To ask what crash report data we hold about your installation, or to have it deleted, contact us through the Nexgile Code repository at <https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode> and we will give you a private channel. Please do not post personal data in a public issue.

## Changes to this policy

We will update the "Last updated" date above and describe material changes in the release notes.

## Contact

Nexgile Technologies Pvt Ltd — <https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode>
