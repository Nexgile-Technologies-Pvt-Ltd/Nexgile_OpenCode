# Nexgile Code Documentation

Nexgile Code is a desktop app for working with an AI agent across your files, tools and data sources. These pages ship with the app, so they work offline. The app keeps a copy in `~/.nexgile-opencode/docs/`, and the agent reads the same files when it needs product guidance.

## Getting around

- **Help > Documentation** opens this page, and **Help > Get Help** says how to report a problem.
- **Learn more** links in settings and empty screens open the matching page here.
- The same pages are published online at `https://code.nexgile.com/docs/<page>`.

## Guides

| Page | What it covers |
|---|---|
| [Sources](./sources.md) | Connect MCP servers, REST APIs and local folders |
| [Source setup guides](./source-guides.md) | Service-specific steps for GitHub, Linear, Slack, Google, Microsoft and more |
| [Skills](./skills.md) | Reusable instruction sets the agent can use |
| [Slash commands](./slash-commands.md) | The `/` menu: permission levels, agents, sub-agents, skills, plugin commands, steering files and built-in commands |
| [Bring your setup](./bring-your-setup.md) | Taking over rules, commands, agents, skills, hooks, sources, permissions and keys of the keyboard from other tools, also into a cloud workspace |
| [Custom agents](./custom-agents.md) | Agent profiles with their own instructions, tools, permissions and hooks, and `/agent-name` commands |
| [Project rules and ignore files](./project-rules.md) | `AGENTS.md`, steering files and when each reaches the agent, and `.nexgileignore` for files the agent must not see |
| [Hooks](./hooks.md) | Commands and checks that run when something happens: a prompt, a tool call, a saved file, the end of a task |
| [Plugins](./plugins.md) | Skills, sources, slash commands and sub-agents bundled in one folder, switched on by keyword |
| [Workflows](./workflows.md) | Steps the app runs as chats of their own, with approvals, pause and resume |
| [Permissions](./permissions.md) | The levels Manual, Edit automatically, Plan, Auto and Bypass permissions, and permission rules |
| [Statuses](./statuses.md) | Workflow states for sessions |
| [Labels](./labels.md) | Tag and filter sessions, auto-apply rules |
| [Automations](./automations.md) | Scheduled and event-driven prompts and commands |
| [Workspaces](./workspaces.md) | Separate setups for different contexts |
| [Themes](./themes.md) | Colors and preset themes |
| [Design systems](./design-systems.md) | How artifacts take your project's colours and fonts, your default and the machine default |
| [Installing](./installing.md) | Supported systems, downloads for macOS, Windows and Linux, checking a download, updates, uninstalling and removing your data, troubleshooting |
| [Get help](./get-help.md) | Reporting a problem with Export Logs, the support and security contacts, privacy |
| [Managed settings](./managed-settings.md) | MDM, Group Policy and policy-file settings for organizations: models, MCP servers, permission mode, team steering, update channel |
| [App settings and preferences](./app-settings.md) | `config.json`, `preferences.json`, `editor-settings.json` with its language servers, and the Settings screens |
| [Office add-ins](./office-addins.md) | Working with the agent inside Excel and PowerPoint |
| [Sharing](./sharing.md) | Sharing sessions and pages |

## Cloud and Specs

Nexgile Cloud runs the same agent in workspaces in the cloud, which you open in your browser and share with your
organisation. Nexgile Specs, in the same web app, is where a team writes specs together, approves them and tracks
their work items. These pages are for Cloud and Specs, not for the desktop app.

| Page | What it covers |
|---|---|
| [Getting started with Cloud](./cloud-getting-started.md) | From a new account to a first finished task: the terms, the GitHub App, a repository, an AI connection |
| [Cloud workspaces](./cloud-workspaces.md) | What a workspace is, stopping when idle and waking, what it keeps, limits, unused workspaces |
| [Tasks in Cloud](./cloud-tasks.md) | Giving the agent work, following and answering it, stopping it, its pull requests |
| [Work from a chat](./cloud-chats.md) | Giving the agent work from Slack, connecting your account, its messages and buttons |
| [The company map](./cloud-company-map.md) | What the words and the numbers of a company mean: finding one, asking a question, writing an entry and approving it |
| [Repositories in Cloud](./cloud-repositories.md) | What the GitHub App may do and why, private repositories, trusting a repository, removing access |
| [AI connections in Cloud](./cloud-ai-connections.md) | API keys, models, which sign-ins work in the cloud, the organisation's shared keys |
| [What Cloud does not do yet](./cloud-differences.md) | What the desktop app does that Cloud does not, and what to do instead |
| [Security in Cloud](./cloud-security.md) | How workspaces are kept apart, what they may reach, how keys and secrets are kept, what staff can see, reporting a vulnerability |
| [Running an organisation in Cloud](./cloud-admin.md) | Roles, invitations, members who leave, secrets, usage, the audit log, exporting and deleting |
| [Notifications in Cloud](./cloud-notifications.md) | What you are told about, in the app, by email and in your browser, and how to choose |
| [Plans and billing in Cloud](./cloud-billing.md) | Plans and limits, changing plans, invoices, failed payments |
| [Single sign-on for Cloud and Specs](./cloud-sso.md) | Verified domains, OpenID Connect and SAML, requiring it, the owners' way in when the provider fails |
| [The Cloud API](./cloud-api.md) | API tokens and scopes, calls, errors, rate limits, the reference |
| [Get help with Cloud and Specs](./cloud-help.md) | Reaching support, when we answer, the status page, what to send |
| [Getting started with Specs](./specs-getting-started.md) | Opening Specs, a project and its people, a repository, a first specification and its requirements |
| [Where everything is in Specs](./specs-places.md) | Every page of the menu, every tool, every tab of the settings, with who has it and its address |
| [Editing specs](./specs-editing.md) | Writing together, suggestions, comments, versions, printing and files, working offline |
| [Approvals in Specs](./specs-approvals.md) | The steps of a specification, asking for an approval, approving, opening a step again, who may approve |
| [Work items in Specs](./specs-work-items.md) | From tasks to items, board, list and roadmap, releases, pull requests, handing an item to an agent |
| [The agent in Specs](./specs-agents.md) | Asking the agent, accepting what it wrote, skills, what runs by itself, model and cost, its limits |
| [Knowledge, feedback and tests in Specs](./specs-knowledge.md) | Handbooks, meetings and other sources, what users say, test cases, test runs and bugs |
| [Guests, sharing and files](./specs-sharing.md) | Showing a document or a design to somebody, guests, public pages, files to hand over |
| [Connect a coding agent to Specs](./specs-mcp.md) | Claude Code, Cursor and other agents through MCP, signing in, what they may do |

## Reference for the agent

| Page | What it covers |
|---|---|
| [Artifacts](./artifacts.md) | Making and changing pages, docs, decks, designs, sheets, dashboards and whiteboards |
| [Slides and designs](./slides-and-designs.md) | The `slides` and `design` blocks in chat |
| [Spreadsheets](./spreadsheets.md) | Excel workbooks with `xlsx-tool` |
| [Pages](./pages.md) | Authoring HTML pages and their data bridge |
| [Browser tools](./browser-tools.md) | The built-in browser tool |
| [Data tables](./data-tables.md) | Rendering tabular data |
| [Mermaid](./mermaid.md) | Diagram syntax that renders in chat |
| [HTML preview](./html-preview.md), [PDF preview](./pdf-preview.md), [Image preview](./image-preview.md), [Markdown preview](./markdown-preview.md) | Rich previews in chat |
| [LLM tool](./llm-tool.md) | Calling a secondary model from a session |
| [Decisions](./decisions.md) | The decision layer |
| [Tool icons](./tool-icons.md) | Icons for CLI commands in chat activity |

## Where things live

| Path | Contents |
|---|---|
| `~/.nexgile-opencode/config.json` | App settings, LLM connections, workspace list |
| `~/.nexgile-opencode/preferences.json` | Your name, timezone, language and other personal preferences |
| `~/.nexgile-opencode/workspaces/<workspace>/.nexgile/` | A workspace: sources, skills, sessions, statuses, labels, automations |
| `~/.nexgile-opencode/docs/` | These docs (rewritten from the app bundle on every launch) |
| `~/.nexgile-opencode/themes/` | Preset themes |
