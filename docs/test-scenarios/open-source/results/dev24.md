# dev24: StackStorm/st2

<!-- Made by "bun run oss:harness report dev24" from dev24.json. Do not edit by hand. -->

The product tested with [StackStorm/st2](https://github.com/StackStorm/st2) at `d7293fed0f21` (Python), which replaces
[IBM/IBM-Z-zOS](https://github.com/IBM/IBM-Z-zOS) (REXX, JCL, assembler, Python). How it is done: [README](../README.md).

20 pages pass, 17 were repaired, 0 are blocked, 137 are not checked yet.

| Group | Pages | Routes used | Channels used |
| --- | --- | --- | --- |
| Accounts, organisations, roles and sign-in | 16 of 16 | 139 of 149 | 8 of 16 |
| Connecting code: Git hosts, uploads, templates, specs in a repository | 12 of 12 | 47 of 47 | 14 of 18 |
| Cloud workspaces: chats, terminal, browser, files, AI connections | 9 of 9 | 39 of 40 | 253 of 313 |
| What Nexgile knows of the code: index, graph, history, search, owners, findings | 0 of 13 | 15 of 60 | 9 of 9 |
| Writing specs together: documents, designs, contracts, templates, versions, files | 0 of 14 | 37 of 140 | 1 of 10 |
| The agent: Ask the agent, drafting, skills, automations, MCP, questions for people (in depth) | 0 of 10 | 8 of 124 | 46 of 152 |
| Approval and rules: signatures, publishing, labels, personal data, controls, audit | 0 of 11 | 15 of 96 | 0 of 0 |
| Knowledge: files, document systems, sources, feedback, designs in Figma, old specs | 0 of 17 | 11 of 178 | 0 of 0 |
| From spec to merged code: work items, trackers, cloud runs, pull requests, releases | 0 of 15 | 6 of 110 | 0 of 10 |
| Reading existing code: reverse engineering, features, rules and their evidence | 0 of 13 | 2 of 80 | 0 of 0 |
| Replacing an old system: batch jobs, lost programs, parity, data, switch-over | 0 of 12 | 1 of 110 | 0 of 0 |
| Several projects and products: programmes, requests, forks, variants, places, goals | 0 of 9 | 6 of 86 | 0 of 0 |
| Test cases, test runs and bugs; plans, limits, operation of the cloud | 0 of 7 | 9 of 72 | 0 of 0 |
| The desktop app and what it shares with the web app: editor, artifacts, pages, settings | 0 of 16 | 0 of 0 | 44 of 122 |

## Accounts, organisations, roles and sign-in

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/sign-in](../../../../docs/cloud/sign-in.md) | pass | Email codes (wrong, old, sent again), sessions of two browsers, signing out everywhere, asked to sign in again for settings that matter, an account deleted and the sign-in after it refused |
| [cloud/signing-in](../../../../docs/cloud/signing-in.md) | fixed (`6503e91b`) | Sign-up from nothing, from an invitation and from a guest link, second link of the same invitation, sign in again by code while signed in, subprocessor list with confirmation, waitlist, legal page |
| [cloud/single-sign-on](../../../../docs/cloud/single-sign-on.md) | fixed (`d2846f2e`) | OpenID Connect and SAML with providers of my own: seven forged SAML answers refused, wrong secret, provider down, joining, removed person, enforcement, owner's way past it, domain taken by another organisation, domain removed while enforced |
| [cloud/single-sign-on-entra-id](../../../../docs/cloud/single-sign-on-entra-id.md) | pass | Both ways of the guide against the settings page with stand-in providers: every field, address and refusal of the text exists on the screen; a real tenant is in 1104 |
| [cloud/single-sign-on-google-workspace](../../../../docs/cloud/single-sign-on-google-workspace.md) | pass | The steps on our side with a stand-in SAML provider: metadata pasted and as a file, ACS and entity id, missing email attribute, expired answer; a real Workspace is in 1104 |
| [cloud/single-sign-on-okta](../../../../docs/cloud/single-sign-on-okta.md) | pass | The steps on our side with OIDC and SAML stand-ins: redirect address, test sign-in with the attributes received, turn on, turn off signs people out; a real Okta is in 1104 |
| [cloud/organisations-and-roles](../../../../docs/cloud/organisations-and-roles.md) | pass | Every role against the settings and the project, ownership passed on and back, last owner cannot leave, last day of a member ran out (token refused at once), organisation deleted and restored from the email |
| [cloud/organisation-settings](../../../../docs/cloud/organisation-settings.md) | pass | Each page as owner and editor: name, address, time zone, allowed hosts with six bad lines, switches for the agent, personal data rules, export downloaded and read, twelve pages at 390 px; the short address was repaired by dev172 |
| [cloud/api-tokens](../../../../docs/cloud/api-tokens.md) | fixed (`814c549c`) | Personal and service tokens with every scope, what a role may not give, use, revoke, expiry, token of a member whose last day passed answers 401, list read again when it changes |
| [cloud/oauth](../../../../docs/cloud/oauth.md) | pass | Discovery, registration with bad and javascript addresses, consent, read-only consent, wrong verifier, refresh with rotation, a program connected over MCP with 22 tools, revoked under Connected apps |
| [cloud/notifications](../../../../docs/cloud/notifications.md) | fixed (`e48e5c8e`) | Bell, inbox, archive, each kind on and off per organisation, reset, emails, unsubscribe while signed out with a changed link; bell sentences missing from the first strings |
| [cloud/notifications-and-tokens](../../../../docs/cloud/notifications-and-tokens.md) | pass | The page step by step as a member and as an owner: unread count over two organisations, filters, email settings, tokens made and ended |
| [specs/roles](../../../../docs/specs/roles.md) | pass | Owner, admin, editor, commenter, viewer, organisation viewer, stranger and signed out against every button of the project's pages and the calls behind them |
| [specs/guests](../../../../docs/specs/guests.md) | fixed (`6b206f17`) | Guest for one document, a whole spec and a whole project: approve, send back, comment, role changed, last day, extended, ended, confirming, mail domains, resend, withdraw, agent switched off; four repairs |
| [specs/deputies](../../../../docs/specs/deputies.md) | fixed (`b8b04ff5`) | Set by the person and by an owner with the keyboard only, both names on an approval, end before start, same person twice refused, changed, ended; first press on Save was lost |
| [specs/handover](../../../../docs/specs/handover.md) | pass | Passed on work items, reviews, approvals and connections, refused for somebody without the role with the reason, member removed with the list of what stays, connections asked of the new person |

## Connecting code: Git hosts, uploads, templates, specs in a repository

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/connect-a-repository](../../../../docs/cloud/connect-a-repository.md) | pass | Workspace of st2 made on the screen, trusted, stopped, started, deleted; links outside refused; five repositories at most; editor, viewer, owner, phone |
| [cloud/github-app](../../../../docs/cloud/github-app.md) | pass | Second installation, link of another person, used, cancelled, spoofed; suspend, uninstall; a person's GitHub account linked, refused twice, limit of agents switched |
| [cloud/git-hosts](../../../../docs/cloud/git-hosts.md) | fixed (`990698332`) | Six hosts connected side by side, wrong addresses, 2,100 projects, narrower sign-in, quiet project in use, roles, phone |
| [cloud/azure-devops](../../../../docs/cloud/azure-devops.md) | pass | Secret, certificate and token, each with wrong ones first; service hooks with right, wrong, repeated and 30 MB events; export and merge with a reviewer's change |
| [cloud/bitbucket](../../../../docs/cloud/bitbucket.md) | fixed (`93308d3c4`) | Workspace connected, sign-in replaced by one that reads less, repositories gone are counted, workspaces stop, export opens a request |
| [cloud/bitbucket-server](../../../../docs/cloud/bitbucket-server.md) | pass | Project SHOP with a read-only token: list, export refused with the missing permission named, roles, removal |
| [cloud/gitlab](../../../../docs/cloud/gitlab.md) | fixed (`990698332`) | Tokens ending, revoked, narrow; signed webhooks of push and merge requests; more than 2,000 projects; export and merge request |
| [cloud/git-server](../../../../docs/cloud/git-server.md) | pass | Ten kinds of wrong addresses, add, take out, remove by typed name, read by nobody else |
| [cloud/git-relay](../../../../docs/cloud/git-relay.md) | pass | Relay paired once, stopped, back, token refused, repository and push right taken out of its file, export through it |
| [cloud/code-upload](../../../../docs/cloud/code-upload.md) | pass | Thirteen broken or dangerous archives refused with their reason, two versions compared, network cut in the middle, deleted, viewer reads |
| [specs/repository](../../../../docs/specs/repository.md) | fixed (`18ef0d56e`) | Export and import on five hosts, conflicts by region and by hand, merge with a reviewer's change, downloads, folders, code owners |
| [specs/repository-templates](../../../../docs/specs/repository-templates.md) | pass | Six templates right and wrong, five bad name rules, repository started, not granted, given up, connected with its first item |

## Cloud workspaces: chats, terminal, browser, files, AI connections

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/workspaces-and-runners](../../../../docs/cloud/workspaces-and-runners.md) | fixed (`e57d6c74f`) | Create, start, idle stop, scheduled wake, crash and crash loop, resize, time zone, share, stop and delete with the page open elsewhere, name typed wrong, fourth running workspace refused with the reason, link of a deleted workspace; every role and a person of another organisation |
| [cloud/working-in-a-workspace](../../../../docs/cloud/working-in-a-workspace.md) | pass | As owner, editor, viewer: five chats at once in the small workspace, two people saving one file, allowed hosts narrowed and tried by the agent, Python 3.11 and 3.12, npm, yarn, pnpm and C built, rename, links with route, waking, crash, offline and signed out |
| [cloud/browser-and-terminal](../../../../docs/cloud/browser-and-terminal.md) | fixed (`4ef6feb3b`) | Terminal, several shells, a server of the terminal opened by the agent and by hand, files given to a page, copy link, pick, issues, environment with test account, kept sign-in used and forgotten, as owner, editor and viewer; three defects repaired |
| [cloud/files-in-the-browser](../../../../docs/cloud/files-in-the-browser.md) | fixed (`d57c157ad`) | Tree, editor, preview, search, upload, download, rename, move, delete, conflicts of two people, large, empty, broken and oddly named files, as owner, editor, viewer; a settings file now opens in the editor |
| [cloud/features-in-the-browser](../../../../docs/cloud/features-in-the-browser.md) | pass | Uploads, downloads, terminal, Browser panel, previews, all shortcuts, blocked notifications, creation in the panel and in its own tab, export as page and PDF, frames site away and Retry, settings files, read-only shortcuts and the notes of what is only in the desktop app |
| [cloud/scheduled-tasks](../../../../docs/cloud/scheduled-tasks.md) | fixed (`38ba784c5`) | Form with wrong day, 29 February, past and empty time, double press, Plan and Auto; time zones of browser and workspace; a stopped workspace woke on time; edit, run now, history, one thread continued, GitHub event trigger; coordinator as owner makes a task, as editor is refused; viewer reads only; the switch cloud.tasks.start held runs and was counted missed |
| [cloud/sources](../../../../docs/cloud/sources.md) | fixed (`d81d12ba4`) | Marketplace, catalog and declared servers, sign-in by link (denied, somebody else, twice, blocked window), sign out, tool permissions and a 197k-token answer, API key refused, delete, as owner, editor and viewer; an editor could add a source through the agent, repaired |
| [cloud/ai-connections](../../../../docs/cloud/ai-connections.md) | fixed (`d92d3fa96`) | First connection as owner, editor and viewer, Skip for now, wrong key, no answer, wrong model, 402 429 500, 20 tests then refused, offline while a form is open keeps what was typed, second connection becomes the default, profiles, shared connection for chosen workspaces only |
| [cloud/organisation-ai](../../../../docs/cloud/organisation-ai.md) | fixed (`f9d0f06b4`) | Shared connections with chosen workspaces, last error with where, replace key, delete, allowed models and MCP servers with refusals in the workspace, default permissions, default connection, members' own connections, Nexgile's model on, off, twice in a hurry and beside a default; owner, editor refused, viewer reads |

## Not reachable on a local stack

| Route or channel | Why |
| --- | --- |
| `LLM_Connection:getUsage` | Only for ChatGPT, OpenRouter, Requesty and Unbound accounts, a real account at another company (#1104) |
| `LLM_Connection:list` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `LLM_Connection:setWorkspaceDefault` | No screen of the web app calls it: workspace overrides are saved with the workspace settings |
| `browser-empty-state:launch` | The start page of a browser window of the desktop app sends it; the Browser panel of the web app shows its own start page |
| `browser-pane:click` | No screen of the web app calls it: a person's clicks and keys go through browser-pane:input and the agent uses its own browser tool inside the runner; both were used |
| `browser-pane:dock` | The Browser panel of the web app is always docked beside the chat; only the desktop app has browser windows to dock |
| `browser-pane:evaluate` | No screen of the web app calls it: a person's clicks and keys go through browser-pane:input and the agent uses its own browser tool inside the runner; both were used |
| `browser-pane:fill` | No screen of the web app calls it: a person's clicks and keys go through browser-pane:input and the agent uses its own browser tool inside the runner; both were used |
| `browser-pane:focus` | The web app shows no Open window button; only a desktop app has a window of the browser to bring forward |
| `browser-pane:screenshot` | No screen of the web app calls it: a person's clicks and keys go through browser-pane:input and the agent uses its own browser tool inside the runner; both were used |
| `browser-pane:scroll` | No screen of the web app calls it: a person's clicks and keys go through browser-pane:input and the agent uses its own browser tool inside the runner; both were used |
| `browser-pane:select` | No screen of the web app calls it: a person's clicks and keys go through browser-pane:input and the agent uses its own browser tool inside the runner; both were used |
| `browser-pane:snapshot` | No screen of the web app calls it: a person's clicks and keys go through browser-pane:input and the agent uses its own browser tool inside the runner; both were used |
| `browser-pane:undock` | The Browser panel of the web app is always docked beside the chat; only the desktop app has browser windows to undock |
| `chatgpt:cancelOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `chatgpt:completeOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `chatgpt:completeOAuthFromUrl` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `chatgpt:getAuthStatus` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `chatgpt:logout` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `chatgpt:startOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `copilot:cancelOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `copilot:getAuthStatus` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `copilot:logout` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `copilot:startOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `drafts:delete` | No screen of the web app calls it: an empty draft is saved with drafts:set instead |
| `drafts:get` | No screen of the web app calls it: the drafts are read all at once by drafts:getAll |
| `file:exists` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `file:openDialog` | The web app answers it itself with the browser's own file chooser and uploads the files; Add files was used in chats and in the Library |
| `file:readAttachment` | No screen of the web app calls it: attachments are read with file:readUserAttachment |
| `file:readUserAttachment` | A draft asks for it only when a file has a path on the person's computer; the web app never gets one and keeps the file's content in the draft |
| `oauth:complete` | In the cloud a sign-in ends at the service's own address (oauth:completeHosted), used with the fake sign-in of a tool server |
| `pi:getApiKeyProviders` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `projects:deleteAsset` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `projects:listAssets` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `projects:uploadAsset` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `resources:export` | Send to workspace shows only with a second workspace in the same app; a cloud workspace holds exactly one |
| `resources:import` | Send to workspace shows only with a second workspace in the same app; a cloud workspace holds exactly one |
| `server:getActiveSessions` | The app has no method for this channel: only a program that talks to a server of its own (the headless server's tools) uses it |
| `server:getHealth` | The app has no method for this channel: only a program that talks to a server of its own (the headless server's tools) uses it |
| `server:getStatus` | The app has no method for this channel: only a program that talks to a server of its own (the headless server's tools) uses it |
| `server:getWorkspaces` | The app has no method for this channel: only a program that talks to a server of its own (the headless server's tools) uses it |
| `session:getModel` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `sessions:export` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `sessions:getBackgroundTaskOutput` | Only a chat on the Claude agent has background tasks in this panel, and that needs a real Anthropic account (#1104) |
| `sessions:getMetadata` | Only the desktop app's quick window (CraftyApp) asks for it; the web app has no quick window |
| `sessions:getNotes` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `sessions:import` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `sessions:killShell` | The app has no method for this channel: only a program that talks to a server of its own (the headless server's tools) uses it |
| `sessions:markAllRead` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `sessions:setNotes` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `sessions:stopBackgroundTask` | Only a chat on the Claude agent has background tasks in this panel, and that needs a real Anthropic account (#1104) |
| `shell:openFile` | The web app answers it itself with a download of the file, used from the editor and from chats |
| `shell:openUrl` | The web app opens the link in a new browser tab itself, used from chats and from the Browser panel |
| `shell:showInFolder` | The web app answers it itself with the file's path and the buttons Copy path and Download |
| `sources:create` | No screen of the web app calls it: the agent and the MCP page add sources by other functions |
| `sources:test` | No screen of the web app calls it: sources are tested by the agent's tool source_test |
| `system:versions` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `tasks:list` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `tasks:validate` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `window:getMode` | The web app answers it itself: there is one window, the browser tab |
| `window:getWorkspace` | The web app answers it itself: the workspace is the one in the page's address |
| `workspaces.rpc` | This is the WebSocket itself; it carried every chat of this test, but a socket upgrade is not written as a request line, so the count stays 0 |
