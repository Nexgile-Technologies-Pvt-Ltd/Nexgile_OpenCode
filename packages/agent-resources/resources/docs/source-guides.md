# Source Setup Guides

Service-specific setup steps for common sources. Read [sources.md](./sources.md) first for the general setup process, the `config.json` schema and the testing workflow. Endpoints and scopes change over time, so confirm current URLs with a web search or the in-app browser before writing a config.

Each guide has **Setup hints**: follow them before creating the source.

## GitHub

- Type `mcp`, provider `github`, URL `https://api.githubcopilot.com/mcp/`, `authType: "bearer"`.
- **Setup hints:** first check whether the GitHub CLI is installed and signed in (`gh auth status`). If it is, the agent can often use `gh` directly and no source is needed. Otherwise ask the user for a fine-grained personal access token. OAuth does not work with this server.
- Plan (the read-only permission level): allow read tools (`get_*`, `list_*`, `search_*`).

## Linear

- Type `mcp`, provider `linear`, URL `https://mcp.linear.app`, `authType: "oauth"`.
- **Setup hints:** run `source_test`, then `source_oauth_trigger`. Ask which teams or projects the user cares about and record them in `guide.md`.

## Slack

- Type `api`, provider `slack`, base URL `https://slack.com/api/`, OAuth through `source_slack_oauth_trigger`.
- Pick a scope set with `api.slackService`: `messaging`, `channels`, `users`, `files` or `full` (default), or list exact `slackUserScopes`.
- **Setup hints:** the app must be built with `SLACK_OAUTH_CLIENT_ID` and `SLACK_OAUTH_CLIENT_SECRET`, and the Slack app must list `https://code.nexgile.com/auth/callback` as a Redirect URL (Slack only allows HTTPS redirects, so that Nexgile page hands the sign-in back to the app). If `source_slack_oauth_trigger` reports that Slack OAuth is not configured, tell the user instead of retrying.

## Google services (Gmail, Google Calendar, Google Drive, Google Docs, Google Sheets)

- Type `api`, provider `google`, OAuth through `source_google_oauth_trigger`.
- Base URLs and `api.googleService` values:

| Service | Base URL | `googleService` |
|---|---|---|
| Gmail | `https://gmail.googleapis.com/gmail/v1/` | `gmail` |
| Google Calendar | `https://www.googleapis.com/calendar/v3/` | `calendar` |
| Google Drive | `https://www.googleapis.com/drive/v3/` | `drive` |
| Google Docs | `https://docs.googleapis.com/v1/` | `docs` |
| Google Sheets | `https://sheets.googleapis.com/v4/` | `sheets` |

- **Setup hints:** Google sign-in needs an OAuth client the user creates in Google Cloud Console. See the Gmail section of [sources.md](./sources.md#gmail-and-other-google-services) for the client type and where to put the client ID and secret. Enable the matching API in the Google Cloud project, or calls fail with 403.

## Microsoft services (Outlook, Microsoft Calendar, Teams, SharePoint, OneDrive)

- Type `api`, provider `microsoft`, base URL `https://graph.microsoft.com/v1.0/`, OAuth through `source_microsoft_oauth_trigger`.
- Set `api.microsoftService` because one Graph URL serves every service: `outlook`, `microsoft-calendar`, `teams`, `sharepoint` or `onedrive`. Use `microsoftScopes` for exact scopes.
- **Setup hints:** the app must be built with `MICROSOFT_OAUTH_CLIENT_ID` (a "Mobile and desktop applications" app registration; no secret). Work or school accounts may need an administrator to approve the app.

## Craft

- Type `api`, provider `craft`, base URL `https://connect.craft.do/my/api/v1/`, or type `mcp` with a Craft MCP link (`https://mcp.craft.do/links/<id>/mcp`).
- **Setup hints:** ask the user to create the link in Craft and paste it. Treat the link as a secret; do not write it into `guide.md`.

## Filesystem (local folders)

- Type `local`, with `local.path` set to the folder, for example an Obsidian vault or a code repository.
- **Setup hints:** confirm the path exists before creating the source, and use an absolute path. Run `source_test` to check access.

## Brave Search

- Type `mcp`, provider `brave`, transport `stdio`, command `npx -y @modelcontextprotocol/server-brave-search`, with `BRAVE_API_KEY` in the server environment.
- **Setup hints:** stdio servers need Node.js and must be allowed in the workspace (`localMcpServers.enabled`, see [workspaces.md](./workspaces.md)).

## Memory

- Type `mcp`, provider `memory`, transport `stdio`, command `npx -y @modelcontextprotocol/server-memory`, no auth.
- **Setup hints:** same stdio requirements as Brave Search.
