# Nexgile Code

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)

Nexgile Code is a desktop app for working with AI agents on your own computer. It runs on macOS, Windows and Linux. You chat with an agent in sessions, and it reads and edits your files, runs commands, browses the web and connects to your tools (MCP servers, REST APIs and local folders), with permission modes that decide what it may do without asking.

Nexgile Code is built by Nexgile Technologies Pvt Ltd. It is **based on [Craft Agents](https://github.com/craft-ai-agents/craft-agents-oss)** by Craft Docs Ltd., used under the Apache License 2.0. It is not affiliated with or endorsed by Craft Docs Ltd. See [NOTICE](NOTICE) and [TRADEMARK.md](TRADEMARK.md).

## Product scope

The desktop app (macOS, Windows and Linux) is the product that ships today. The same agent without a window is `nexgile`, the program for the terminal ([docs/terminal](docs/terminal/README.md)). The app has no remote-server or server mode and no Telegram, WhatsApp or Lark messaging. The repository keeps a small headless server (`packages/server`) and a test client (`apps/test-client`) as internal test tools for checking the RPC handlers (`--validate-server`); they are private packages and are not shipped in any release.

Two more products are being built in this repository: a **cloud** product (connect a Git repository and run agent tasks in a cloud workspace, as in the desktop app) and **collaborative specs** (several people build specs and create tasks together). Their folders (`apps/web`, `apps/cloud-runner`, `apps/platform-api` and the new packages below) are being filled in issue by issue (`apps/web` already runs the shared app in a browser on the headless server), and they are never bundled into the desktop app. See [docs/platform-restructure-plan.md](docs/platform-restructure-plan.md).

## Install

Download Nexgile Code from **<https://code.nexgile.com/download/>**, which offers the right file for your computer. Every release is published at `https://code.nexgile.com/releases/<version>/`, and `https://code.nexgile.com/releases/latest/` always holds the newest stable one.

Or install it from the command line, for your user:

```bash
curl -fsSL https://code.nexgile.com/install-app.sh | bash          # macOS, Linux (AppImage)
```

```powershell
irm https://code.nexgile.com/install-app.ps1 | iex                 # Windows
```

[Installing Nexgile Code](https://code.nexgile.com/docs/installing/) ([source](packages/agent-resources/resources/docs/installing.md)) lists the supported systems and explains installing, checking a download, updates, uninstalling and removing your data.

### Build from source

For developers. Requires [Bun](https://bun.sh/) 1.x.

```bash
git clone https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode.git
cd Nexgile_OpenCode
bun install
bun run electron:start
```

## Features

- **Sessions**: an inbox of chats with status workflow (Todo, In Progress, Needs Review, Done), flags, labels and full history saved to disk
- **Several AI providers**: Anthropic (API key or Claude Pro/Max), OpenAI, Google AI Studio, ChatGPT Plus (Codex), GitHub Copilot, DeepSeek, OpenRouter, Ollama and any OpenAI- or Anthropic-compatible endpoint, with per-workspace defaults
- **Sources**: connect MCP servers (stdio or HTTP), REST APIs (Google, Slack, Microsoft and others) and local folders. Tell the agent "add Linear as a source" and it sets the source up
- **Skills**: reusable agent instructions stored per workspace
- **Permission modes**: Explore (read-only), Ask to Edit (asks before changes, the default) and Auto, with custom rules
- **Sandbox**: agent shell commands (and, if you choose, local MCP servers) run in an isolated environment per session, with a blocked / limited / open network policy and an allow-list
- **Built-in browser**: the agent can open, read and act on web pages in a docked browser pane
- **Multi-file diff**: review every file change of a turn in one window
- **Automations**: start agent sessions on a schedule or when labels, statuses or tools change
- **File attachments**: drag in images, PDFs and Office documents
- **Themes**: app and workspace themes

## Quick start

1. Launch the app.
2. Add an AI connection: pick a provider and enter an API key or sign in.
3. Create a workspace to hold your sessions.
4. Optionally connect sources (MCP servers, APIs, folders).
5. Start a session and describe what you want done.

### Permission modes

| Mode | Shown as | Behaviour |
|------|---------|----------|
| `safe` | Explore | Read-only, blocks all write operations |
| `ask` | Ask to Edit | Asks for approval before changes (default) |
| `allow-all` | Auto | Approves all commands |

Press **Shift+Tab** in the chat to cycle modes.

### Keyboard shortcuts

| Shortcut | Action |
|----------|--------|
| `Cmd/Ctrl+N` | New chat |
| `Cmd/Ctrl+1/2/3` | Focus sidebar / list / chat |
| `Cmd/Ctrl+/` | Keyboard shortcuts dialog |
| `Shift+Tab` | Cycle permission modes |
| `Enter` | Send message |
| `Shift+Enter` | New line |

## Privacy

Your workspaces, chats and credentials stay on your computer. Messages go only to the AI provider you configure. Crash reports are **opt-in**: the app asks once, and you can change it in **Settings > App > Privacy**. Nothing is sent to Nexgile until you agree. Read the full [privacy policy](PRIVACY.md).

The hosted products, Cloud and Specs, have their own privacy notice, terms of service, acceptable use policy, subprocessor list, cookie notice and data processing agreement: the web app publishes them at `/legal/privacy`, `/legal/terms` and the other `/legal/*` pages, from the texts in [apps/web/src/legal/](apps/web/src/legal/) ([how they are published](docs/legal/publishing.md)).

## Development

```bash
# Hot reload development
bun run electron:dev

# Build and run
bun run electron:start

# Type checking
bun run typecheck:all

# Tests
bun test

# Electron end-to-end tests (build the app first; on Linux run under xvfb-run)
bun run test:e2e

# The web app (apps/web) on the headless server: see apps/web/README.md
bun run --cwd apps/web dev
```

Debug logs are written in development, and with `--debug` in packaged builds (see Troubleshooting).

The cloud and specs products run locally with one command, `bun run cloud:dev` (PostgreSQL, mail
catcher and object storage in Docker; platform-api, the web app, a runner and the fakes on the
host). See [docs/cloud/local-stack.md](docs/cloud/local-stack.md).

### Build-time environment variables

Some values are baked into the build. Put them in a `.env` file at the repository root:

```bash
# Crash reporting: the DSN of Nexgile's own Sentry project. Leave unset for builds that must never report.
NEXGILE_SENTRY_DSN=https://<key>@<org>.ingest.sentry.io/<project>

# OAuth apps for Slack and Microsoft sources
MICROSOFT_OAUTH_CLIENT_ID=your-client-id
SLACK_OAUTH_CLIENT_ID=your-slack-client-id
SLACK_OAUTH_CLIENT_SECRET=your-slack-client-secret
```

Even with a DSN, no crash report is sent unless the user opts in.

**Note:** Google OAuth credentials are not baked into the build. Users provide their own through the source configuration, see below.

**Microsoft without `MICROSOFT_OAUTH_CLIENT_ID`:** a Microsoft source can bring its own app registration instead. Register an app in the Microsoft Entra admin center with the redirect URIs `https://code.nexgile.com/auth/callback` (the sign-in relay; a build with `NEXGILE_OAUTH_RELAY_URL` set uses that address instead) and `http://localhost/callback` under **Mobile and desktop applications** (not Web, no client secret), then add its IDs to the source's `config.json`:

```json
{
  "api": {
    "microsoftService": "outlook",
    "microsoftOAuthClientId": "your-application-client-id",
    "microsoftTenantId": "your-directory-tenant-id"
  }
}
```

`microsoftTenantId` is needed only for a single-tenant app. Changing `microsoftOAuthClientId` signs the source out; sign in again afterwards.

### Google OAuth Setup (Gmail, Calendar, Drive, YouTube, Search Console)

Google integrations require you to create your own OAuth credentials. This is a one-time setup.

#### 1. Create a Google Cloud Project

1. Go to [Google Cloud Console](https://console.cloud.google.com)
2. Create a new project (or select an existing one)
3. Note your Project ID

#### 2. Enable Required APIs

Go to **APIs & Services → Library** and enable the APIs you need:
- **Gmail API** - for email integration
- **Google Calendar API** - for calendar integration
- **Google Drive API** - for file storage integration

#### 3. Configure OAuth Consent Screen

1. Go to **APIs & Services → OAuth consent screen**
2. Select **External** user type (unless you have Google Workspace)
3. Fill in required fields:
   - App name: e.g., "My Nexgile Code"
   - User support email: your email
   - Developer contact: your email
4. Add scopes (optional - can leave default)
5. Add yourself as a test user (required for External apps in testing mode)
6. Complete the wizard

#### 4. Create OAuth Credentials

1. Go to **APIs & Services → Credentials**
2. Click **Create Credentials → OAuth Client ID**
3. Application type: **Desktop app** (Nexgile Code signs in through a callback server on your own computer, `http://localhost:<port>/callback`, which Google allows for Desktop-app clients on any port; no redirect URI needs registering)
4. Name: e.g., "Nexgile Code"
5. Click **Create**
6. Note the **Client ID** and **Client Secret**

#### 5. Configure in Nexgile Code

When setting up a Google source (Gmail, Calendar, Drive, YouTube, Search Console, etc.), add these fields to your source's `config.json`:

```json
{
  "api": {
    "googleService": "gmail",
    "googleOAuthClientId": "your-client-id.apps.googleusercontent.com",
    "googleOAuthClientSecret": "your-client-secret"
  }
}
```

Or simply tell the agent you want to connect Gmail/Calendar/Drive - it will guide you through entering your credentials.

#### Security Notes

- Your OAuth credentials are stored encrypted alongside other source credentials
- Never commit credentials to version control
- For production use, consider getting your OAuth consent screen verified by Google

## Supported LLM Providers

Nexgile Code supports multiple ways to connect to LLM providers:

### Direct Connections

| Provider | Auth | Notes |
|----------|------|-------|
| **Anthropic** | API key or Claude Max/Pro OAuth | Direct Claude connection via the Claude Agent SDK |
| **Google AI Studio** | API key | Gemini models with native Google Search grounding built in |
| **ChatGPT Plus / Pro** | Codex OAuth | Sign in with your ChatGPT subscription — uses OpenAI's Codex models |
| **GitHub Copilot** | OAuth (device code) | One-click authentication with your Copilot subscription |

### Third-Party & Self-Hosted Providers

Additional providers are supported through the **Claude / Anthropic API Key** connection by choosing a custom endpoint:

| Provider | Endpoint | Notes |
|----------|----------|-------|
| **OpenRouter** | `https://openrouter.ai/api` | Access Claude, GPT, Llama, Gemini, and hundreds of other models through a single API key. Use `provider/model-name` format (e.g. `anthropic/claude-opus-5.6`). |
| **Vercel AI Gateway** | `https://ai-gateway.vercel.sh` | Route requests through Vercel's AI Gateway with built-in observability and caching. |
| **Ollama** | `http://localhost:11434` | Run open-source models locally. No API key required. |
| **Custom** | Any URL | Any OpenAI-compatible or Anthropic-compatible endpoint. |

### More providers

Pick these in the provider list of **I use other provider** (onboarding) or **Settings → AI → Add connection**. Each has its own fields and a **Get … API Key** link.

| Provider | Setup | Models |
|----------|-------|--------|
| **LM Studio** | Base URL of the local server (default `http://localhost:1234`); no key. Start LM Studio's local server first. | **Refresh Models** lists the loaded models |
| **LiteLLM** | Base URL of the proxy (default `http://localhost:4000`); key optional | **Refresh Models** |
| **Requesty** | API key; optional custom base URL (default `https://router.requesty.ai/v1`) | **Refresh Models** |
| **Unbound** | API key | **Refresh Models** |
| **Poe** | API key; base URL (default `https://api.poe.com/v1`) | **Refresh Models** |
| **SambaNova** | API key | Built-in list with prices and context windows |
| **Fireworks AI**, **Baseten** | API key | The Pi SDK catalog |
| **Qwen Code** | The OAuth credentials file the official Qwen client writes (default `~/.qwen/oauth_creds.json`); the token is refreshed when it expires. The free tier has been discontinued. | Built-in list |
| **GCP Vertex AI** | Project ID and region, plus a credentials JSON, a key file path, or application default credentials (`gcloud auth application-default login`) | Claude (Claude Agent SDK, built-in list with prices) or Gemini (Pi SDK) |
| **Microsoft Foundry** | Resource name or endpoint (`https://<resource>.services.ai.azure.com/anthropic`), then the resource key or **Microsoft Entra ID** (your Azure sign-in: `az login`, environment or managed identity) | Claude deployments by name (Claude Agent SDK); a deployment named after a Claude model gets its prices and context window. Azure OpenAI stays a separate provider. |

Requesty and Unbound receive the app's name (`HTTP-Referer`, `X-Title`) with each request, as they ask.

### Architecture

Nexgile Code uses two agent backends:

- **Claude** — powered by the [Claude Agent SDK](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk), which natively supports custom base URLs and provider routing. Anthropic API key, Claude Max/Pro OAuth, and all third-party endpoints use this backend.
- **Pi** — powered by the Pi SDK, which handles Google AI Studio, ChatGPT Plus (Codex OAuth), GitHub Copilot OAuth, and OpenAI API key connections. Pi connections route through their own provider infrastructure.

## Configuration

Configuration is stored at `~/.nexgile-opencode/` (override with `NEXGILE_CONFIG_DIR`).

**Upgrading from a build that used `~/.nexgile/` or `~/.craft-agent/`:** on first launch the app, or `nexgile` in the terminal when that one comes first, copies the old folder to `~/.nexgile-opencode/` (`~/.nexgile/` first, and only when it holds the app's `config.json`, since the Nexgile Code editor extension keeps its own files there; else `~/.craft-agent/`) (workspaces, sessions, sources, credentials, skills, automations, projects), rewrites stored paths to the new folder, and renames `$CRAFT_*` variable references in `automations.json` to `$NEXGILE_*`. Electron's own data folder (built-in browser cookies and logins, window storage, logs) moves with the package rename from `@craft-agent/electron` to `@nexgile/electron` under the OS app-data folder, and is copied the same way (caches excepted). The old folders are left untouched, so you can delete them yourself once you are happy. What cannot be read stays there and is named, and when the copy does not work at all (a full disk) the app says so and does not start empty ([more](docs/desktop/files-that-break.md#when-an-earlier-version-is-taken-over)). The copy is skipped when `NEXGILE_CONFIG_DIR` is set or `~/.nexgile-opencode/` already holds a `config.json`, and `~/.nexgile-opencode/.migrated-from-craft-agent.json` records when it ran. Environment variables now use the `NEXGILE_` prefix instead of `CRAFT_` (webhook secrets exported as `CRAFT_WH_*` are still accepted), and deep links use `nexgilecode://` instead of `craftagents://`.


```
~/.nexgile-opencode/
├── config.json              # Main config (workspaces, LLM connections)
├── credentials.enc          # Encrypted credentials (OS keychain via safeStorage; machine-key AES-256-GCM fallback)
├── preferences.json         # User preferences
├── theme.json               # App-level theme
└── workspaces/
    └── {id}/
        ├── config.json      # Workspace settings
        ├── theme.json       # Workspace theme override
        ├── automations.json  # Event-driven automations
        ├── sessions/        # Session data (JSONL)
        ├── sources/         # Connected sources
        ├── skills/          # Custom skills
        └── statuses/        # Status configuration
```

### Automations

Automations let you automate workflows by triggering actions when events happen in the desktop app: a label is added or removed, the label configuration changes, a session's status or flag changes, the permission mode changes, or a cron schedule comes due.

**Just ask the agent:**
- "Set up a daily standup briefing every weekday at 9am"
- "Notify me when a session is labelled urgent"
- "Track permission mode changes and summarise them"
- "Every Friday at 5pm, summarise this week's completed tasks"

Or configure manually in `~/.nexgile-opencode/workspaces/{id}/automations.json`:

```json
{
  "version": 2,
  "automations": {
    "SchedulerTick": [
      {
        "cron": "0 9 * * 1-5",
        "timezone": "America/New_York",
        "labels": ["Scheduled"],
        "actions": [
          { "type": "prompt", "prompt": "Check @github for new issues assigned to me" }
        ]
      }
    ],
    "LabelAdd": [
      {
        "matcher": "^urgent$",
        "actions": [
          { "type": "prompt", "prompt": "An urgent label was added. Triage the session and summarise what needs attention." }
        ]
      }
    ]
  }
}
```

**Prompt actions** create a new agent session with a prompt. They support `@mentions` for sources and skills, and environment variables like `$NEXGILE_LABEL` and `$NEXGILE_SESSION_ID` are expanded automatically.

**Supported events:** `LabelAdd`, `LabelRemove`, `LabelConfigChange`, `PermissionModeChange`, `FlagChange`, `SessionStatusChange` and `SchedulerTick`. Agent hook events are accepted in the file but run no action.

See the [Automations documentation](packages/agent-resources/resources/docs/automations.md) for the full reference (in the app: Help > Help & Documentation > Automations). Automations of a Specs project in the web app are a separate feature that runs on the server; [docs/specs/automations.md](docs/specs/automations.md) explains how they differ.

## Advanced Features

### Large Response Handling

Tool responses exceeding ~60KB are automatically summarized using Claude Haiku with intent-aware context. The `_intent` field is injected into MCP tool schemas to preserve summarization focus.

### Deep Linking

External apps can navigate using `nexgilecode://` URLs:

```
nexgilecode://allSessions                      # All sessions view
nexgilecode://allSessions/session/session123   # Specific session
nexgilecode://settings                         # Settings
nexgilecode://sources/source/github            # Source info
nexgilecode://action/new-chat                  # Create new session
```

## Repository layout

```
Nexgile_OpenCode/
├── apps/
│   ├── electron/              # Product 1: the desktop app (shell only)
│   │   ├── src/
│   │   │   ├── main/          # Electron main process
│   │   │   └── preload/       # Context bridge
│   │   └── resources/         # Bundled docs, themes, skills, artifact kit, icons
│   ├── web/                   # Products 2 and 3: browser client (scaffold)
│   ├── cloud-runner/          # Product 2: agent host per cloud workspace (scaffold)
│   ├── platform-api/          # Products 2 and 3: control plane, specs service, MCP endpoint (scaffold)
│   ├── agent-runtime/         # The agent Runtime as a program, for a customer's own cloud (scaffold)
│   ├── agent-console/         # The Runtime's Console: approvals, live runs, stop button (scaffold)
│   ├── terminal/              # nexgile, the program for the terminal
│   └── test-client/           # Internal test tool
├── packages/
│   ├── app-ui/                # The app's screens, shared by desktop and web
│   │   └── src/
│   │       ├── renderer/      # React UI (Vite + shadcn)
│   │       ├── shared/        # Client-side types, routes, settings registry
│   │       └── transport/     # RPC client
│   ├── core/                  # Shared types
│   ├── protocol/              # RPC channels, events and data shapes between clients and hosts
│   ├── pi-agent-server/       # Pi agent subprocess (JSONL over stdio)
│   ├── server-core/           # RPC handlers and session management
│   ├── session-mcp-server/    # Session tools exposed over MCP
│   ├── session-tools-core/    # Session-scoped tool implementations
│   ├── ui/                    # Shared React components
│   ├── shared/                # Business logic: agents, config, credentials, sources, sessions, specs
│   ├── server/                # Internal headless server for --validate-server
│   ├── browser-host/          # Browser tools on headless Chromium for cloud runners (scaffold)
│   ├── platform-client/       # Typed client of platform-api (scaffold)
│   ├── db/                    # Control-plane and specs schema and migrations (scaffold)
│   ├── spec-model/            # Pure spec types and grammar (scaffold)
│   ├── agent-spec/            # The agent package: files, schemas, checks, signature; pure (scaffold)
│   ├── agent-ontology/        # The business map: objects, links, rules and actions; pure (scaffold)
│   ├── data-across/           # One question over several sources: its plan, the closed process, and the match of records
│   ├── agent-connectors/      # Ready connections: one description for each outside system; pure
│   ├── agent-picture/         # A workflow as a picture, for the pages of Studio and of the Console
│   ├── agent-runtime/         # The Runtime's library: engine, gateway, ledger, approvals (scaffold)
│   └── adk/                   # The developer kit for TypeScript (scaffold)
└── infra/                     # Cloud deployment files (scaffold)
```

`apps/test-client` and `packages/server` are internal test tools (private, never shipped).

## Tech stack

| Layer | Technology |
|-------|------------|
| Runtime | [Bun](https://bun.sh/) |
| AI | [@anthropic-ai/claude-agent-sdk](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk) and the Pi SDK |
| Desktop | [Electron](https://www.electronjs.org/) + React |
| UI | [shadcn/ui](https://ui.shadcn.com/) + Tailwind CSS v4 |
| Build | esbuild (main) + Vite (renderer) |
| Crash reporting | [Sentry](https://sentry.io), opt-in |

## Troubleshooting

### Debug mode

To launch the packaged app with verbose logging, pass `-- --debug` (note the double dash):

**macOS:**
```bash
"/Applications/Nexgile Code.app/Contents/MacOS/Nexgile Code" -- --debug
```

**Windows (PowerShell):**
```powershell
& "$env:LOCALAPPDATA\Programs\@nexgileelectron\Nexgile Code.exe" -- --debug
```

**Linux:**
```bash
./nexgile-code -- --debug
```

Logs are written to:
- **macOS:** `~/Library/Logs/@nexgile/electron/main.log`
- **Windows:** `%APPDATA%\@nexgile\electron\logs\main.log`
- **Linux:** `~/.config/@nexgile/electron/logs/main.log`

## License

Nexgile Code is licensed under the Apache License 2.0, see [LICENSE](LICENSE). It includes software from Craft Agents, Copyright 2026 Craft Docs Ltd., also under the Apache License 2.0; see [NOTICE](NOTICE).

The cloud web app shows the licence, NOTICE, [TRADEMARK.md](TRADEMARK.md) and the list of the third-party packages it includes at `/legal/notices`; each container image holds the same files in `/usr/share/doc/nexgile/`, and `bun run licenses:check` checks every dependency's licence against [scripts/licenses/policy.json](scripts/licenses/policy.json). Dependencies that come with terms beyond their licence are in [docs/legal/third-party-terms.md](docs/legal/third-party-terms.md).

This project uses the [Claude Agent SDK](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk), which is subject to [Anthropic's Commercial Terms of Service](https://www.anthropic.com/legal/commercial-terms).

"Craft" and "Craft Agents" are trademarks of Craft Docs Ltd. and are used here only to describe where Nexgile Code comes from. See [TRADEMARK.md](TRADEMARK.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). To merge a new Craft Agents release from upstream, follow [docs/upstream-merges.md](docs/upstream-merges.md).

## Security

### Sandbox for agent commands

Settings > App > Sandbox. Off by default; once on, commands cannot change anything outside the session's working directory, even when you approve them.

- Each session's shell commands (the Pi `bash` tool and the Claude `Bash` tool) run in an isolated environment: the computer's files are read-only, only the session's working directory, its session folder and package caches (`~/.npm`, `~/.cache`, …) are writable, `/tmp` is private to the session, and credential folders (`~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.nexgile-opencode`, the OS keyring, …) are hidden, also where a link leads to them (`~/.ssh` into `~/dotfiles`).
- Network for those commands: **Blocked** (no network), **Limited** (only hosts on the allow-list, enforced by a per-session proxy) or **Open**. This is separate from the app's proxy under Network; allowed traffic still goes through that proxy.
- Optionally, local (stdio) MCP servers start inside the same sandbox.
- If no sandbox is available, commands run on the computer and Settings says so, unless "Never run commands outside the sandbox" is on.

| Platform | Sandbox | Notes |
|---|---|---|
| Linux | [bubblewrap](https://github.com/containers/bubblewrap) | `sudo apt install bubblewrap socat` (or your distribution's packages). The Claude backend's Bash also needs socat, and a user namespace inside bubblewrap's, which AppArmor's limit on unprivileged user namespaces refuses (Ubuntu 23.10 and later); without either, Claude sessions get no Bash tool while the sandbox is on and Settings says why |
| macOS | `sandbox-exec` (Seatbelt) | Built in |
| Windows | WSL2 + bubblewrap in the Linux VM | `wsl --install`, then `sudo apt install bubblewrap` inside it. Pi commands run in Linux; Limited network falls back to Blocked. Claude sessions get no Bash tool while the sandbox is on |

### Local MCP Server Isolation

When spawning local MCP servers (stdio transport), sensitive environment variables are filtered out to prevent credential leakage to subprocesses. Blocked variables include:

- `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN` (app auth)
- `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`
- `GITHUB_TOKEN`, `GH_TOKEN`, `OPENAI_API_KEY`, `GOOGLE_API_KEY`, `STRIPE_SECRET_KEY`, `NPM_TOKEN`

To explicitly pass an env var to a specific MCP server, use the `env` field in the source config.

### Approved Variables for `${VAR}` in MCP Config

A source's `config.json` can refer to the app's environment variables as `${NAME}` in the MCP `command`, `args`, `env` values, `url` and `headers` values. Only variables on an approved list expand, so a source config cannot pull a secret out of your environment unless you approved it:

```json
"mcp": {
  "transport": "stdio",
  "command": "${HOME}/bin/github-mcp",
  "env": { "GITHUB_TOKEN": "${GITHUB_TOKEN}" }
}
```

- **Approved:** the reference is replaced with the variable's value. `${NAME:-fallback}` uses the fallback when the variable is not set.
- **Not approved:** the reference is not expanded; the server receives the text `${GITHUB_TOKEN}` as written. The source's page shows a warning naming the variable and the field, with an **Approve** button. The warning also goes to the Output panel's MCP channel and the session log, to the agent in its source context, and into the `source_test` result.
- **Approved but not set:** the reference stays as written and is reported the same way (unless it has a fallback).

**Settings → Permissions → MCP config variables** shows and edits the list. It is stored in `config.json` as `mcpApprovedEnvVars` (absent means the default list). The default list holds locations and language settings and nothing that is usually a secret: `HOME`, `USER`, `USERNAME`, `LOGNAME`, `PATH`, `SHELL`, `LANG`, `LC_ALL`, `TMPDIR`, `TEMP`, `TMP`, the `XDG_*_HOME` and `XDG_RUNTIME_DIR` folders, and on Windows `USERPROFILE`, `HOMEDRIVE`, `HOMEPATH`, `APPDATA`, `LOCALAPPDATA`, `PROGRAMFILES` and `SYSTEMROOT`. An entry ending in `*` approves a prefix (`MY_SERVER_*`); a lone `*` is refused. Names ignore case. Changes apply the next time a source connects.

Earlier versions passed `${...}` text to MCP servers unchanged, so an existing config keeps working the same way until you approve the variable it names; the source page tells you which one. The isolation above is separate and unchanged: an approved `${GITHUB_TOKEN}` in a source's `env` passes the token to that one server, while servers still do not inherit it from the app.

### Built-in Browser Site Allow-list and Block-list

**Settings → Browser → Site access** limits which sites the built-in browser can open, for you and for the agent. The lists are stored in `config.json` as `browserSitePolicy: { "allowList": [...], "blockList": [...] }`.

- **Block-list:** these sites never open, even if they are also on the allow-list.
- **Allow-list:** when it has entries, only these sites open; when empty, every site that is not blocked opens.

One entry per line (blank lines and lines starting with `#` are ignored):

| Entry | Matches |
|---|---|
| `example.com` | example.com and all its subdomains |
| `*.example.com` | subdomains of example.com only |
| `example.com:8080` | example.com (and subdomains) on port 8080 |
| `example.com/docs` | pages under `/docs` on example.com and its subdomains (`/docs`, `/docs/a`, not `/docsearch`) |
| `https://example.com/docs` | that exact scheme and host, pages under `/docs` |
| `*` | every site |

The lists apply to web (http/https) addresses: pages and frames, whether reached by typing an address, a search, a link, a redirect, back/forward, a pop-up, a script or the agent's `browser_tool`. A refused page is cancelled before any request reaches the site; the browser shows why in its place, and the agent's `navigate` fails with an error that names the rule. The app's own pages (new tab, `about:`, `data:` and `file:` pages) are not affected. With an allow-list, remember that sites a page embeds in frames (sign-in, captcha, video providers) must be listed too.

To report security vulnerabilities, please see [SECURITY.md](SECURITY.md).
