# Sources in the cloud

A source connects a workspace to something outside it: an MCP server, an API such as Slack or Google, or a folder. In
the cloud, a workspace's sources live on its runner, and so does each source's sign-in: **a sign-in belongs to the
workspace, and every member's chats in that workspace use it.** This page says who can do what, how signing in to a
source works from the browser, what each ending of a sign-in means, and what the platform's operators set up. The
technical detail is in WEB-16 (#442); an Owner or Admin can choose for a source that [each person signs in with their own
account](personal-sign-ins.md) instead, and then there is no sign-in of the workspace; the runner's side is in
[`apps/cloud-runner/README.md`](../../apps/cloud-runner/README.md#source-sign-ins-web-16).

## Who can do what

The workspace role decides (D11; [working-in-a-workspace.md](working-in-a-workspace.md) says how a person gets one).

| | Viewer | Editor | Owner |
|---|---|---|---|
| See the sources, their tools and the catalog | yes | yes | yes |
| Sign in to a source that exists, sign in again, paste a code, cancel a sign-in, test a source | | yes | yes |
| Add or delete a source, change a tool's permission, install from the catalog or an MCP config | | | yes |
| Change registries and marketplaces, sign a source out, approve environment variables for MCP servers | | | yes |

A call the role does not allow is refused (`FORBIDDEN_ROLE`), whatever the screen shows. The agent keeps to it too: it
adds, changes or repairs a source's files only in a chat turn that the workspace's owner alone wrote, and tells anybody
else to ask them (`packages/shared/src/agent/core/owner-settings-guard.ts`). The screens follow the same
table: an editor sees **Sign in** but no **Delete**, install or approve buttons, and a viewer sees the sources read
only, without **Sign in**. Organisation owners and admins have no workspace role unless the workspace's owner adds them.

## Signing in to a source

1. In the workspace, you press **Sign in** on a source (on the source's page under Sources, or on a chat's sign-in
   card). The page says that everyone who works in the workspace will use this sign-in.
2. A popup opens on the provider's page (Slack, Google, the MCP server's own sign-in), and you approve there.
3. The provider sends your browser back to Nexgile at `/api/v1/oauth/source-callback`. Nexgile checks the sign-in and
   hands the provider's code to your workspace's runner, which exchanges it for the source's tokens and keeps them in
   the workspace.
4. The popup lands on `/oauth/done`, which says how it ended and closes itself; the source shows as connected and is on
   (also one the agent left off because it could not reach it yet), and a chat that asked for the sign-in carries on.

A remote MCP server that a folder's `mcp.json` (or a plugin) declares needs no word about its sign-in there: when the
server answers 401 and publishes where to sign in, the source shows **Sign in** like any other
(`packages/shared/src/sources/server-sign-in.ts`). `"authType": "oauth"`, `"bearer"` or `"none"` beside the `url` says it
beforehand. A server that refuses and publishes no sign-in wants a key: add it under `headers`. A sign-in belongs to the
server's address: another address under the same name, or a source that was deleted, starts without one.

A repository has one source for each server its files declare, however many worktrees its threads work in. What you do to
it (switching it off, in Sources or in a workstream's Tools, a tool's permission, the sign-in) holds in every thread; the
server runs in the thread's worktree, as the file there declares it, and a file whose contents nobody approved yet asks
first (`packages/shared/src/mcp-config/project.ts`).

If your browser blocks the popup, the page shows **Continue sign-in** instead: it opens the provider's page in a new
tab, and the source connects the same way (the tab then says you can close it). **Start over** replaces a sign-in
whose window you closed or lost. A provider that shows a code instead of sending you back takes the code pasted on the
sign-in card, as in the desktop app.

The address the provider sends you back to is fixed: the runner refuses any other (a local port, another site), so a
code can never be sent anywhere else.

A sign-in link (the provider's redirect back) works **once**, for **10 minutes**, and only for **the person who
started the sign-in**, who must still be an editor or the owner of the workspace when they come back. Nexgile keeps
only a fingerprint (SHA-256) of the sign-in's state; the code, the state and the provider's tokens never reach a log, an
audit row or an address after the callback.

### How a sign-in can end

The popup's page (`/oauth/done?result=<result>`) says one of these:

| `result` | What happened | What to do |
|---|---|---|
| `ok` | The source is connected. | Nothing. |
| `denied` | You (or the provider) declined on the provider's page. | Sign in again and approve. |
| `error` | The provider refused the code, the workspace did not answer in time, or something else failed. | Sign in again; if it keeps failing, check the source's settings. |
| `expired` | The link was used already, is older than 10 minutes, or the workspace restarted since you started (sign-ins in progress are kept in the runner's memory). | Start the sign-in again. |
| `wrong_account` | You are signed in to Nexgile as someone other than the person who started this sign-in. Nothing was connected. | Open the source from your own account. A link someone sent you never works for you. |
| `forbidden` | You can no longer change this workspace's sources (a viewer, or removed from the workspace since you started). | Ask the workspace's owner. |
| `signed_out` | You were not signed in to Nexgile when the provider sent you back (or your session had ended). The link is still unused. | Sign in to Nexgile, then start the sign-in again. |
| `workspace_unavailable` | The workspace was stopped and did not start within 60 seconds, or it failed. | Start the workspace, then sign in again. |

A stopped workspace is started for the sign-in (it may take a little while), and stops again when idle as usual.

### After the sign-in: refresh and signing out

- **Refresh.** The runner refreshes a source's access token by itself with the refresh token the provider gave, shortly
  before the token runs out (within its last 5 minutes, or at once when it already has), so none that has expired is sent
  when an answer begins; one that runs out in the middle of it is [renewed there](#when-the-key-changes-while-an-agent-works). A provider that hands out a new refresh token each time (rotation) is followed. When the provider refuses the
  refresh (the grant was revoked on its side, or ran out), the source shows as needing a new sign-in, and chats go on
  without it.
- **Signing out** is the owner's: **Sign out** beside **Sign in again** on the source's page. The runner first revokes the
  refresh token at the provider (RFC 7009), so the provider ends the whole grant, then deletes the workspace's tokens,
  and the source needs a new sign-in. The provider is told when it says where: an MCP server whose OAuth metadata names
  a `revocation_endpoint`, an API source that finds its sign-in from its `baseUrl` (the same metadata), or an API
  source whose `api.oauth` block names `revocationUrl`. Google, Microsoft and Slack sources, and providers without such
  an endpoint, are not told; the tokens are still deleted. A provider that cannot be reached does not stop the sign-out.

### When the key changes while an agent works

One answer can take hours, and its connections to the sources were made when it began. Somebody may replace the key of a source meanwhile, and a
sign-in may run out.

- **A server over the network (MCP).** When it refuses a request for its key (401 or 403), the runner reads the newest key of the source, or renews the
  sign-in, and sends the same request once more. The agent hears nothing of it, and its next calls have the new key at once. A sign-in that the
  server took back before its time is renewed too, at most once a minute. The new key goes only to the address that the connection was made with.
- **An API.** Its tool reads the key for each request.
- **A program in the workspace (stdio).** It got its key when it was started, and keeps it until the answer ends. With the next message it is started again with
  the new one.
- **Nothing else is there.** When the source has no other key and its sign-in cannot be renewed, the agent hears what the server said, and the source
  shows that it needs a new sign-in.

`packages/server-core/src/sources/newest-key.ts`; played in a real workspace by `apps/web/e2e/keys-changed-in-work.e2e.ts`.

### Your own Google client

The platform's built-in Google client covers the usual Google sources. If your source uses a Google OAuth client of
your own (`googleOAuthClientId` in the source's `config.json`), the cloud needs a **Web application** client (the
README's **Desktop app** client is for the desktop app only): the source's page shows the redirect URI to add, with a
**Copy** button. In the Google Cloud console, create an OAuth client of type Web application and add that address,
`<your Nexgile address>/api/v1/oauth/source-callback`, under **Authorized redirect URIs**. Google's documentation:
<https://developers.google.com/identity/protocols/oauth2/web-server>.

## Network access

A runner reaches only the hosts on its workspace's egress allow-list (RUN-09). A remote MCP server, an API source or a
marketplace on a host that is not on it cannot connect from the cloud, even after a successful sign-in. The runner can
tell which hosts its allow-list lets through (`cloud-workspace:check-egress`, the same check as its gateway), so the
screens name a refused host:

- a source's page says **Not reachable from the cloud** and, for each refused host, "Ask an organisation admin to allow
  `<host>` in Settings > Network access". For the built-in Google, Microsoft and Slack sources it checks the provider's
  sign-in and API hosts too. (An MCP server's own sign-in hosts are found only by its discovery when it signs in.)
  An allowed host is reached on its ports 80 and 443 only, and never by an IP address. A source at another port or at an
  IP address is told that no setting can allow it, and that it needs another address.
  `localhost` is the workspace itself, which no setting can allow either: an MCP server that runs in the workspace is
  given by its command. A failed server on the MCP Servers page says the same.
- the MCP install and marketplace dialogs and the Directory's **Add registry** and **Add marketplace** say the same
  before you save. Saving is still allowed: an admin may add the host later.

**Settings > Network access** (`/o/<slug>/settings/network`, organisation owners and admins; editors and viewers do
not see it) holds the organisation's extra allowed hosts, one per line: an exact host name such as `api.example.com`,
or `*.example.com` for every name under it, at most 200. Each wrong line is named before you save (a scheme, a path or a
port, an IP address, a wildcard anywhere but the front, more than 253 characters, a second copy, the 201st entry), **Save**
waits for a change, and buttons add the hosts of the built-in Google, Microsoft and Slack sources and those that
building Java, .NET, Go, Rust, PHP and Ruby projects (PHP and Ruby themselves come from conda-forge), conda-forge's packages or a browser for Playwright, Puppeteer or
Cypress needs (`network-model.ts`; each host was found by a real download). The page also lists,
read only, the hosts every workspace reaches anyway (package registries, GitHub and the AI providers). The list is
`GET` and `PUT /api/v1/orgs/:orgId/settings/egress` (a change is audited as `org.egress_changed` with the hosts added
and removed); **a workspace gets it when it next starts**, so stop and start a running workspace after a change (the
agents of Specs start again by themselves). A host
that resolves only to private addresses is still refused. When someone else saved the list while you edited it, Save puts
their changes next to yours, says so, and saves nothing until you press it again.

## Local servers and folders

- A local (stdio) MCP server runs in the runner's sandbox, with the workspace as its only writable place. Its command
  must be in the runner's image (`node`, `npx`, `bun`, `bunx`, `python3`, `uv` and `uvx`) or installed in the workspace. A
  command that downloads its package when it starts (`npx`, `uvx`, `bunx`) keeps it in the sandbox's temporary folder, since
  the home folder is read only (`SANDBOX_TOOL_CACHE_ENV` in `packages/shared/src/mcp/stdio-launch.ts`); the package
  index (`pypi.org`, `registry.npmjs.org`) is on every workspace's list. A server that a
  folder's `mcp.json` declares runs in that folder, so it can name its script from there (`tools/prices.mjs`). An MCP server on your own computer is not offered
  in the cloud; the desktop app keeps it.
- A server that a folder declares waits for **Review MCP servers** and **Approve** by the workspace's owner. The review
  names what the server runs or connects to and the variables it asks for.
- `${NAME}` in a server's `command`, `args`, `env`, `url` or `headers` takes the value of that variable, or of the
  workspace's secret of that name, once the owner approved the name (on the review, on the source's page, or in
  **Settings > Permissions > MCP config variables**). Until then the server gets the text as written and the source's
  page says so. An open chat takes an approval, a changed secret or a changed command with its next message. A local
  server is also given the workspace's secrets under their own names, like every command
  ([organisation-settings.md](organisation-settings.md)).
- A folder source must be a folder inside the cloud workspace; any other path is refused with "Only folders in this
  cloud workspace can be used". A source that the agent adds (**Add Source**) is tested by the same rules: a folder
  outside the workspace fails, and a host that the organisation's network refuses is named, with who can allow it.
- **Test now**, beside **Last Tested** on a source's page, runs that test again, for example after an admin allowed the
  host and the workspace was started again (`sources:test`). What came out is stored in the source, so the old error goes
  away once the source answers; it also goes away when a chat, or **Start** in Settings > MCP Servers, reaches the server.

## A workspace's sources, for automations

`GET /api/v1/orgs/:orgId/workspaces/:workspaceId/sources` (route `sourceSignIns.listSources`; owner, editors and viewers
of the workspace) lists the sources of a running workspace: slug, name, type (`mcp`, `api`, `local`), whether it is
enabled and, for a source with a sign-in, its connection status. It never holds a URL, a header or a credential. It
never starts the workspace: a stopped one answers `{ "sources": null, "reason": "workspace_stopped" }`, and a runner
that does not answer within 10 seconds answers 503 `unavailable`. A member who was not added to the workspace gets
403, anyone outside the organisation 404. SAG-04's source picker reads it.

## For operators

### Routes

| Route | Who | What |
|---|---|---|
| `GET /api/v1/oauth/source-callback` (`sourceSignIns.callback`) | the provider's redirect, with the person's session cookie (`SameSite=Lax`) | checks and completes a sign-in; always a 303 to `/oauth/done?result=…[&source=<slug>]`, with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`. Without a usable session it still redirects (`signed_out`) and clears a refused cookie |
| `GET /api/v1/orgs/:orgId/workspaces/:workspaceId/sources` (`sourceSignIns.listSources`) | `workspace.connect` | the source list above |
| `POST /internal/v1/runner/source-sign-ins` (`runner.sourceSignIns.create`) | a runner's session token | records a sign-in before the tab opens the provider: 201; 400 for a bad body or an `expiresAt` in the past or more than 10 minutes ahead; 403 for a person without a role on the runner's workspace; 409 for a state recorded already; 429 past 20 pending in the workspace |

The callback, in order: the session; the record of `sha256(state)`, read and marked used in one statement (none, used
or expired: `expired`); the person who started it (else `wrong_account`, and the code is never used); `workspace.connect`
with the owner or editor role (else `forbidden`); the workspace running within 60 s (else `workspace_unavailable`); then
the runner's `oauth:completeHosted` as the `source-oauth` service acting for the person (30 s). The steps are in
`apps/platform-api/src/modules/source-sign-ins/callback.ts`.

The access log has the route id, never the path's query; crash reports keep the path only.

### Limits

30 callbacks a minute a person (60 an address), 30 source lists a minute a person, 120 records a minute a runner, 20
sign-ins waiting a workspace, 10 minutes a link: [limits.md](limits.md).

### Records

- `source_sign_ins` (migration `0031`): the state's SHA-256 (the key), the organisation, workspace, person, flow id,
  source slug, `expires_at` and `consumed_at`; organisation row-level security. The daily job `source_sign_ins.sweep`
  deletes rows a day after they expired, used or not ([database.md](database.md)).
- Audit: `source.signed_in` (workspace; the source's slug, the result and the provider's standard OAuth error code) for
  every callback that reaches the workspace step; `authz.denied` (`not_sign_in_starter`, `workspace_viewer`,
  `resource`, `not_member`) for a refused one, in the organisation's log for a member and the platform's for anyone
  else ([audit-log.md](audit-log.md)).
- Logs: on platform-api `source_sign_in_callback` (result, reason code, ids; a warning for `wrong_account` and
  `forbidden`), `source_sign_in_recorded`, `source_sign_in_refused` and `source_list_failed`; on the runner
  `source.signin`.
- Metrics: `source_sign_ins_total{result}` and `source_sign_in_records_total{outcome}` (platform-api),
  `runner_source_oauth_total{step,result}` (runner). The ticket `SourceSignInMisuse` fires when more than 10 links in an
  hour reach the wrong person or flow ([runbook](../runbooks/source-sign-in-misuse.md)).

### Runner environment

PLT-07 sets `NEXGILE_SOURCE_OAUTH_CALLBACK_URL` to `<PLATFORM_PUBLIC_URL>/api/v1/oauth/source-callback`; the runner
sends that address to providers as it is (`NEXGILE_OAUTH_DIRECT_CALLBACK_URL`, set from it). Setting
`NEXGILE_OAUTH_DIRECT_CALLBACK_URL` to an empty string sends sign-ins through the relay page instead, for a provider app
that cannot register the hosted address. The platform's own Google, Microsoft and Slack clients come from
platform-api's platform secrets (PLT-09: `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `MICROSOFT_OAUTH_CLIENT_ID`,
`SLACK_OAUTH_CLIENT_ID`, `SLACK_OAUTH_CLIENT_SECRET`) and reach only the runner's sign-ins, never an agent command or an
MCP server.

### Account tasks (Aryan or the platform owner)

These need Nexgile's provider accounts, so they are not done from the repository:

- [ ] Add the hosted callback of staging and of production (`<PLATFORM_PUBLIC_URL>/api/v1/oauth/source-callback` of
      each) as a redirect URL of Nexgile's cloud **Slack** app.
- [ ] Add the same two addresses as redirect URIs (platform: Web) of Nexgile's cloud **Microsoft** app registration.
- [ ] Create a Google OAuth client of type **Web application** for the cloud with the same two redirect URIs.
- [ ] Set the three apps' ids and secrets in platform-api's environment of staging and production (the variables
      above, or their `_FILE` forms; [secrets-and-keys.md](secrets-and-keys.md#configuration)), never in the
      repository.
- [ ] Sign in to a Slack source and a Google source on staging through the hosted callback, and note the date and the
      browsers used on #442.
