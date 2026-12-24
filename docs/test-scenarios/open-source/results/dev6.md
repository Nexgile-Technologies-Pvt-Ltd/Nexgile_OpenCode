# dev6: FudanSELab/train-ticket

<!-- Made by "bun run oss:harness report dev6" from dev6.json. Do not edit by hand. -->

The product tested with [FudanSELab/train-ticket](https://github.com/FudanSELab/train-ticket) at `313886e99bef` (Java (over 40 services), JavaScript, Python, Go), which replaces
[cicsdev/cics-genapp](https://github.com/cicsdev/cics-genapp) (COBOL for CICS, JCL). How it is done: [README](../README.md).

14 pages pass, 23 were repaired, 0 are blocked, 137 are not checked yet.

| Group | Pages | Routes used | Channels used |
| --- | --- | --- | --- |
| Accounts, organisations, roles and sign-in | 16 of 16 | 131 of 149 | 7 of 16 |
| Connecting code: Git hosts, uploads, templates, specs in a repository | 12 of 12 | 47 of 47 | 12 of 18 |
| Cloud workspaces: chats, terminal, browser, files, AI connections | 9 of 9 | 39 of 40 | 251 of 313 |
| What Nexgile knows of the code: index, graph, history, search, owners, findings | 0 of 13 | 21 of 60 | 9 of 9 |
| Writing specs together: documents, designs, contracts, templates, versions, files | 0 of 14 | 53 of 139 | 1 of 10 |
| The agent: Ask the agent, drafting, skills, automations, MCP, questions for people | 0 of 10 | 19 of 124 | 42 of 152 |
| Approval and rules: signatures, publishing, labels, personal data, controls, audit | 0 of 11 | 21 of 96 | 0 of 0 |
| Knowledge: files, document systems, sources, feedback, designs in Figma, old specs | 0 of 17 | 61 of 178 | 0 of 0 |
| From spec to merged code: work items, trackers, cloud runs, pull requests, releases (in depth) | 0 of 15 | 18 of 110 | 2 of 10 |
| Reading existing code: reverse engineering, features, rules and their evidence | 0 of 13 | 4 of 80 | 0 of 0 |
| Replacing an old system: batch jobs, lost programs, parity, data, switch-over | 0 of 12 | 1 of 110 | 0 of 0 |
| Several projects and products: programmes, requests, forks, variants, places, goals | 0 of 9 | 5 of 86 | 0 of 0 |
| Test cases, test runs and bugs; plans, limits, operation of the cloud | 0 of 7 | 11 of 72 | 0 of 0 |
| The desktop app and what it shares with the web app: editor, artifacts, pages, settings | 0 of 16 | 0 of 0 | 55 of 122 |

## Accounts, organisations, roles and sign-in

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/sign-in](../../../../docs/cloud/sign-in.md) | fixed (#1126, `c4ea9edac`) | Signed out, /o/meridian-rail/specs led to the sign-in page and back; Priya, Vera, Leon and a new person signed in by code; wrong codes, dead codes, a deleted account and the way back after 5 and 15 minutes were tried. The page now says why somebody with an invitation is there. |
| [cloud/signing-in](../../../../docs/cloud/signing-in.md) | fixed (#1126, `c4ea9edac`) | Sign-up by email with bad addresses, the legal page, Welcome with a name, a personal space for Leon, invitations of 12 people (signed out, other address, used, revoked, resent, nonsense), sessions signed out from another browser, account copy and deletion of Leon, refused for Priya as the only owner of Meridian Rail. |
| [cloud/single-sign-on](../../../../docs/cloud/single-sign-on.md) | fixed (#1130, `6503e91b`) | Meridian Rail verified meridian-rail.test; bad domains, gmail.com, punycode refused; OpenID Connect and SAML tested with a wrong secret, wrong key, wrong audience, expired and no email; first sign-in added people, enforcement, full plan, session length, owner back in by code on a phone. |
| [cloud/single-sign-on-entra-id](../../../../docs/cloud/single-sign-on-entra-id.md) | pass | The Entra steps were followed with the fake provider with an issuer per tenant; the domain meridian-rail.test verified first, provider switched while three people were signed in, who had to sign in again; no real Entra tenant was used. |
| [cloud/single-sign-on-google-workspace](../../../../docs/cloud/single-sign-on-google-workspace.md) | pass | The Google steps were followed with the fake provider; gmail.com was refused as a domain, the domain of the company accepted, sign-in with a personal address stayed a code by email; no real Google Workspace was used. |
| [cloud/single-sign-on-okta](../../../../docs/cloud/single-sign-on-okta.md) | pass | The Okta steps were followed with the fake provider as Okta: issuer, client ID and secret, a wrong secret named, a good test, turned on, Chen and Mara came in and got the Editor role; no real Okta tenant was used. |
| [cloud/organisations-and-roles](../../../../docs/cloud/organisations-and-roles.md) | pass | Priya, Rolf, 8 editors and Vera in Meridian Rail: role changes, last owner cannot leave or be demoted, ownership passed to Rolf and back, Rail Lab made, renamed, deleted and restored with the link in the email, Vera refused the restore; a person of acme-dev gets 404. |
| [cloud/organisation-settings](../../../../docs/cloud/organisation-settings.md) | fixed (`c4ea9edac`) | All 19 settings pages of Meridian Rail as owner, editor and viewer, phone and dark: name with 10,000 characters and script, address taken or reserved, time zone, allowed hosts with 10 bad lines, guest rules off and by mail domain, export of 923 kB opened, switches kept after a reload. |
| [cloud/api-tokens](../../../../docs/cloud/api-tokens.md) | pass | Personal token of Priya and a service token of Meridian Rail: no name, 81 characters, no scope, past date; 200 with the scope, 403 without, 401 for /me, 404 for another organisation, 401 at once after Revoke; Vera sees scopes she cannot give greyed with the reason. |
| [cloud/oauth](../../../../docs/cloud/oauth.md) | pass | An MCP client registered by itself, bad redirect addresses refused, consent with Allow, Allow read only and Cancel, wrong verifier and a code used twice 400, refresh, whoami over /mcp, Connected apps with Revoke, then 401 at the next call. |
| [cloud/notifications](../../../../docs/cloud/notifications.md) | pass | Bell and inbox of Priya and Rolf in two tabs: read and archived in one, gone in the other; switches for all and for Meridian Rail alone, reset, mandatory emails locked, without network the switch goes back; 9 kinds of email read in Mailpit. |
| [cloud/notifications-and-tokens](../../../../docs/cloud/notifications-and-tokens.md) | pass | Unsubscribe signed out from the email of a deputy: asked, cancelled, a tampered link refused, done once and for all emails; notification settings and token pages of Priya at 390 px and in dark without sideways scrolling. |
| [specs/roles](../../../../docs/specs/roles.md) | pass | Project RAIL with all 5 roles: Vera, Sam, Emil, Ana and Priya each tried to read, add a work item, a spec, an assumption, change the project and list members; 30 answers agree with the table of the guide. |
| [specs/guests](../../../../docs/specs/guests.md) | fixed (`c4ea9edac`) | Katja approved two documents of Group bookings as a guest and Hugo wrote as a guest Editor of RAIL; guests off, a mail domain not allowed, last day past or too late, member's address; every other address of the organisation answers as not there. Six faults repaired. |
| [specs/deputies](../../../../docs/specs/deputies.md) | fixed (`c4ea9edac`) | Rolf stood in for Priya and approved tasks.md for her, changed to one project and ended by both; Vera set for Emil by an owner; a viewer without the right, end before start, too long, past and the same person twice refused; the activity now names both people. |
| [specs/handover](../../../../docs/specs/handover.md) | pass | Leon left Meridian Rail with 5 things in RAIL: a viewer took one and was refused four with the reason, Emil took the spec, three work items waited on the home page until Fay got them; last day set, removed, Leon's open page closed after 0.3 s. |

## Connecting code: Git hosts, uploads, templates, specs in a repository

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/connect-a-repository](../../../../docs/cloud/connect-a-repository.md) | fixed (`de42399b8`) | In RAIL Priya connected repositories of GitLab, GitHub, Azure DevOps, Bitbucket and Bitbucket Data Center, changed which the agent keeps open three times, set a code page and took it back, scanned again and disconnected; 1,685 files of node_modules were left out. Vera read the list, Hugo (guest) and a person of globex got 404. |
| [cloud/github-app](../../../../docs/cloud/github-app.md) | fixed (`efba2507e`) | GitHub: installed for selected repositories, suspended and unsuspended there, uninstalled (2 repositories left) and attached again, an unknown state read as 'link expired'. Priya linked and unlinked her own account and read its four refusals. The branches of a repository deleted at its host are now 'not found' instead of 'out of reach'. |
| [cloud/git-hosts](../../../../docs/cloud/git-hosts.md) | fixed (#1171, `7a751619f`) | The cards of all six kinds of host were read with keyboard alone, on a phone of 390 px and in the dark. Notices of ending tokens went by mail and in the app (issue 1171), and two accounts of one name at two hosts now carry the host in every button and in the question before one is removed. |
| [cloud/azure-devops](../../../../docs/cloud/azure-devops.md) | fixed (`5481be4a6`) | Connected with a certificate, then a client secret, then a second time with a personal token; 10 refusals of the form read; service hooks made, a wrong password rejected, a push arrived. An export to a deleted repository said 'no branch main', now it says that the repository is gone; an export to Order service opened pull request 2. |
| [cloud/bitbucket](../../../../docs/cloud/bitbucket.md) | pass | Tokens of the workspace (read only), of one repository and of a person connected, 10 wrong addresses and tokens refused in words, webhook made twice, a push and a pull request arrived. The export with the read-only token was refused, with the repository's token it opened pull request 1. A revoked token was named on its card. |
| [cloud/bitbucket-server](../../../../docs/cloud/bitbucket-server.md) | pass | Project SHOP connected with its token (3 repositories) and the whole server with a person's token, wrong path, unknown project, unknown person and a token of Cloud refused in words, webhook made twice, a push arrived, an export to SHOP/web opened pull request 1. An older version of the server was not tried by hand, only by the tests. |
| [cloud/gitlab](../../../../docs/cloud/gitlab.md) | fixed (#1171, `467873ea2`) | Group acme connected after 5 refusals in words (no GitLab there, wrong tokens, unknown host, address of the own machine), webhook with a wrong secret rejected, push, merge request and pipeline arrived, sign-in replaced (4 refusals), 2,500 projects of which 2,000 are listed, default branch develop, tokens that end in 10 and 2 days and one that ended. |
| [cloud/git-server](../../../../docs/cloud/git-server.md) | pass | A plain Git server connected with 2 repositories after 2 refusals in words, one repository added, one removed, the connection removed again. The words for a repository that is not there name the user name or the token, as Git servers do not tell the two apart. |
| [cloud/git-relay](../../../../docs/cloud/git-relay.md) | fixed (`9e08841df`) | The relay program was built and run by hand, paired as 'Depot network', a GitLab behind it connected with 2 repositories. Stopped, the page now says so in Connections too; a refused credential named its command wrongly, repaired. Vera gets 403 for the relays. |
| [cloud/code-upload](../../../../docs/cloud/code-upload.md) | fixed (#1168, `783ae672f`) | The old insurance system (138 files) uploaded as an archive in RAIOLD, a second version with 139 files added and the two compared, 13 bad archives tried (bomb, cut, empty, links, password, paths outside, 20,000 files, a PDF). Pressing twice made three uploads: repaired for all dialogs. |
| [specs/repository](../../../../docs/specs/repository.md) | fixed (`de42399b8`) | Exports to GitLab (58 files of 2 specs, then updated), GitHub, Azure DevOps, Bitbucket and Data Center, one refused because the repository had changed; import of 59 files with 1 conflict and 5 refused files, discarded twice and taken over once; the project as zip with 63 files and two Markdown files. |
| [specs/repository-templates](../../../../docs/specs/repository-templates.md) | fixed (`de42399b8`) | Four templates made and two deleted again, a rule for names set, one template only for owners and admins, a repository created on GitHub from a template and connected to RAIL, a second creation given up half way, the same name twice refused. |

## Cloud workspaces: chats, terminal, browser, files, AI connections

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/workspaces-and-runners](../../../../docs/cloud/workspaces-and-runners.md) | fixed (`f8f9cceea`) | Priya, Rolf (admin), Emil and Vera: workspaces created (300 characters and an empty name refused, double click made one, ready after 8 s), stopped in 3 to 5 s, started in 2 to 8 s, renamed, resized, idle stop after 5 minutes, access roles, role changed while open, runner killed during an answer (back in 8 s), full disk, 17 chats in 2.4 of 4 GB, code index with 1,021 files, deleted by typing the name and restored by the runbook. Nils left: his workspace stopped and Priya passed it to Emil; it did not say whose it had been: repaired. |
| [cloud/working-in-a-workspace](../../../../docs/cloud/working-in-a-workspace.md) | fixed (`9be451f85`) | Priya, Rolf, Emil and Vera in one workspace: every permission mode with two people, questions answered at once, queued messages, plan of 13 claims (12 hold), checkpoints, Undo and Reject after a colleague's change, view only banner, links to screens, names of writers. 9 repairs; first answer after 60 s, 22 claims checked, 20 hold. |
| [cloud/browser-and-terminal](../../../../docs/cloud/browser-and-terminal.md) | pass | Priya and Emil used the terminal (split, closed, long output, Ctrl+C, a server on a port), the browser panel (made-up shop page, sign-in form taken over from the agent, a download, a PDF, a recorded workflow and its GIF), a site without a trusted certificate refused in words. Vera sees Emil's terminal output live, marked View only, and what she types there goes nowhere. |
| [cloud/files-in-the-browser](../../../../docs/cloud/files-in-the-browser.md) | fixed (`7c614f11d`) | Priya, Emil and Vera in the workspace of train-ticket and timetable: files opened, edited, searched, uploaded and downloaded, names with emoji and umlauts, Japanese text in two encodings, broken pictures and documents, a deleted document. Vera reads everything and changes nothing. 6 repairs, among them saving after a refused save, lost names of downloads and Japanese text refused as binary. |
| [cloud/features-in-the-browser](../../../../docs/cloud/features-in-the-browser.md) | fixed (`5313ea370`) | Priya in the workspace of Meridian Rail: all 23 Settings pages, six kinds of creations and their exports, light and dark look, compare and restore of versions, Send a copy, Save to folder (/etc refused), Open in browser with the calculator (130 minutes late, 19.90 EUR gives the whole price), a comment that the agent resolved in version 2. Own agent with emoji and HTML in its name and own slash command made, double click made one; Enter on /time takes the agent and its chip ends it. A creation's preview filled only part of its card, the slash menu put an own agent last and the chat never said which agent answered: repaired. |
| [cloud/scheduled-tasks](../../../../docs/cloud/scheduled-tasks.md) | fixed (`d81d12ba4`) | Templates, /schedule and the project chat made 7 tasks in timetable: wrong minutes, 31 February and a past time refused in words, 29 February goes to 2028. A stopped workspace woke at 14:42 and ran its task at 14:43. Run now by two people at once made one run, history says why the other was skipped. The operator's switch held the clock back for two minutes. Emil could make a task in words: repaired the same hour (#1116). |
| [cloud/sources](../../../../docs/cloud/sources.md) | fixed (`c12de8365`) | Depot search (an MCP server with sign-in), Depot handbook (a REST API) and a folder were added by Priya in words: the network refusal, the folder outside the workspace and a port nobody can open are named. Sign-in denied, closed, blocked, used twice, from Emil's link, signed out and by two people at once; tokens of 20 s refreshed 6 times, a grant the provider forgot asked for a new sign-in. Emil could not add a source, also not as 'I am the owner'. A folder's mcp.json with 4 servers was reviewed, approved, changed and kept disabled. 5 repairs. |
| [cloud/ai-connections](../../../../docs/cloud/ai-connections.md) | fixed (`8561cc331`) | Priya, Emil and Vera in the workspaces of Meridian Rail and Rail Lab: first screen Choose your provider with Skip for now, own connection added, edited, set as default and deleted, the last one kept; a model that answers 401, 402, 429, 500, 404, nothing, nonsense, HTML or half an answer: each has its own words and Retry. An unknown model and a window that is too small had the wrong words, and with own connections off the first screen still asked for a key: repaired. |
| [cloud/organisation-ai](../../../../docs/cloud/organisation-ai.md) | fixed (`225df90ed`) | Priya as owner, Rolf as admin, Emil, Vera, a person of another organisation: shared connections of Meridian Rail and Rail Lab made, renamed, tested, given another key and deleted; -5 seconds, a price of -1, HTML as a model id, http, private and local addresses refused in words; a context window of 5,000 now says that no room is left; two admins at once get 409 and Reload; policies for models, MCP servers and default permissions hold in the workspace; 0.2079 USD equals tokens times price. Before the repair an address on port 8443 or an IP address was saved though no workspace can reach it. |

## Not reachable on a local stack

| Route or channel | Why |
| --- | --- |
| `LLM_Connection:list` | No screen calls it: a search for its method in packages/app-ui and apps/web finds only the table of channels |
| `LLM_Connection:setWorkspaceDefault` | No screen calls it: a search for its method in packages/app-ui and apps/web finds only the table of channels |
| `browser-empty-state:launch` | The start page of a browser window of the desktop app sends it; the web app's Browser panel has its own start page, which was used |
| `browser-pane:click` | No screen calls it: a person's clicks and keys in the Browser panel go through browser-pane:input, and the agent uses its own browser tool in the runner; both were used |
| `browser-pane:dock` | The web app's Browser panel shows a stream and always stands beside the chat; only the desktop app has browser windows that it can dock, undock and bring to the front |
| `browser-pane:fill` | No screen calls it: a person's clicks and keys in the Browser panel go through browser-pane:input, and the agent uses its own browser tool in the runner; both were used |
| `browser-pane:focus` | The web app's Browser panel shows a stream and always stands beside the chat; only the desktop app has browser windows that it can dock, undock and bring to the front |
| `browser-pane:screenshot` | No screen calls it: a person's clicks and keys in the Browser panel go through browser-pane:input, and the agent uses its own browser tool in the runner; both were used |
| `browser-pane:scroll` | No screen calls it: a person's clicks and keys in the Browser panel go through browser-pane:input, and the agent uses its own browser tool in the runner; both were used |
| `browser-pane:select` | No screen calls it: a person's clicks and keys in the Browser panel go through browser-pane:input, and the agent uses its own browser tool in the runner; both were used |
| `browser-pane:snapshot` | No screen calls it: a person's clicks and keys in the Browser panel go through browser-pane:input, and the agent uses its own browser tool in the runner; both were used |
| `browser-pane:undock` | The web app's Browser panel shows a stream and always stands beside the chat; only the desktop app has browser windows that it can dock, undock and bring to the front |
| `chatgpt:cancelOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: Add connection lists both under Only in the desktop app |
| `chatgpt:completeOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: Add connection lists both under Only in the desktop app |
| `chatgpt:completeOAuthFromUrl` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: Add connection lists both under Only in the desktop app |
| `chatgpt:getAuthStatus` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: Add connection lists both under Only in the desktop app |
| `chatgpt:logout` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: Add connection lists both under Only in the desktop app |
| `chatgpt:startOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: Add connection lists both under Only in the desktop app |
| `copilot:cancelOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: Add connection lists both under Only in the desktop app |
| `copilot:getAuthStatus` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: Add connection lists both under Only in the desktop app |
| `copilot:logout` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: Add connection lists both under Only in the desktop app |
| `copilot:startOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: Add connection lists both under Only in the desktop app |
| `drafts:delete` | The app reads all drafts at once with drafts:getAll and saves with drafts:set, also an empty one; get and delete have no caller in app-ui or web |
| `drafts:get` | The app reads all drafts at once with drafts:getAll and saves with drafts:set, also an empty one; get and delete have no caller in app-ui or web |
| `file:exists` | No screen calls it: a search for its method in packages/app-ui and apps/web finds only the table of channels |
| `file:openDialog` | The web app answers it itself (method-dispositions.ts): the browser's file chooser, a download, a new browser tab, or a notice with the path; used from chats, the editor and the Library |
| `file:readAttachment` | Only comments name it in app-ui; pictures and files of a chat are read through other channels, which were used |
| `file:readUserAttachment` | Only an attachment that is a path on the person's own computer is read this way; a browser gives no path, and the bytes of an attached file stay in the draft |
| `git:createWorktree` | No screen calls it: a search for its method in packages/app-ui and apps/web finds only the table of channels |
| `git:listRepos` | No screen calls it: a search for its method in packages/app-ui and apps/web finds only the table of channels |
| `oauth:complete` | The desktop's way: in the cloud a sign-in ends at the service's own address (oauth:completeHosted), which was used with the made-up sign-in of a tool server |
| `pi:getApiKeyProviders` | No screen calls it: a search for its method in packages/app-ui and apps/web finds only the table of channels |
| `projects:deleteAsset` | No screen calls it: a search for its method in packages/app-ui and apps/web finds only the table of channels |
| `projects:listAssets` | No screen calls it: a search for its method in packages/app-ui and apps/web finds only the table of channels |
| `projects:uploadAsset` | No screen calls it: a search for its method in packages/app-ui and apps/web finds only the table of channels |
| `resources:export` | Send to another workspace appears only where the window knows two workspaces; a window of the cloud knows the one that it opened |
| `resources:import` | Send to another workspace appears only where the window knows two workspaces; a window of the cloud knows the one that it opened |
| `server:getActiveSessions` | The window's app has no method for it: only a program that talks to a server of its own (the headless server) uses it |
| `server:getHealth` | The window's app has no method for it: only a program that talks to a server of its own (the headless server) uses it |
| `server:getStatus` | The window's app has no method for it: only a program that talks to a server of its own (the headless server) uses it |
| `server:getWorkspaces` | The window's app has no method for it: only a program that talks to a server of its own (the headless server) uses it |
| `session:getModel` | No screen calls it: a search for its method in packages/app-ui and apps/web finds only the table of channels |
| `sessions:export` | No screen calls it: a search for its method in packages/app-ui and apps/web finds only the table of channels |
| `sessions:getBackgroundTaskOutput` | The chips that call it come only from the background shells and agents of the Claude Agent SDK; with the DeepSeek models of this test background work is a terminal or a chat of its own, both tried |
| `sessions:getMetadata` | Only the desktop app's small companion window reads it |
| `sessions:getNotes` | No screen calls it: a search for its method in packages/app-ui and apps/web finds only the table of channels |
| `sessions:import` | No screen calls it: a search for its method in packages/app-ui and apps/web finds only the table of channels |
| `sessions:killShell` | The window's app has no method for it: only a program that talks to a server of its own (the headless server) uses it |
| `sessions:markAllRead` | No screen calls it: a search for its method in packages/app-ui and apps/web finds only the table of channels |
| `sessions:setNotes` | No screen calls it: a search for its method in packages/app-ui and apps/web finds only the table of channels |
| `sessions:stopBackgroundTask` | The chips that call it come only from the background shells and agents of the Claude Agent SDK; with the DeepSeek models of this test background work is a terminal or a chat of its own, both tried |
| `shell:openFile` | The web app answers it itself (method-dispositions.ts): the browser's file chooser, a download, a new browser tab, or a notice with the path; used from chats, the editor and the Library |
| `shell:openUrl` | The web app answers it itself (method-dispositions.ts): the browser's file chooser, a download, a new browser tab, or a notice with the path; used from chats, the editor and the Library |
| `shell:showInFolder` | The web app answers it itself (method-dispositions.ts): the browser's file chooser, a download, a new browser tab, or a notice with the path; used from chats, the editor and the Library |
| `system:versions` | No screen calls it: a search for its method in packages/app-ui and apps/web finds only the table of channels |
| `tasks:list` | No screen calls it: a search for its method in packages/app-ui and apps/web finds only the table of channels |
| `tasks:validate` | No screen calls it: a search for its method in packages/app-ui and apps/web finds only the table of channels |
| `threads:resumeThreads` | The cloud runner carries threads on by itself after a stop (seen on the screen with a thread stopped in the middle), so the line with the Resume button does not appear |
| `window:getMode` | The web app answers it itself (method-dispositions.ts): there is one window, the browser tab, and its workspace is the one in the address |
| `window:getWorkspace` | The web app answers it itself (method-dispositions.ts): there is one window, the browser tab, and its workspace is the one in the address |
| `workspaces.rpc` | The WebSocket of an open workspace: every chat, terminal and file of this test went through it, but a socket upgrade is not written as a request line |
