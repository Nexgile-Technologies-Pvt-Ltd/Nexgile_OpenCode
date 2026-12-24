# dev39: spinnaker/spinnaker

<!-- Made by "bun run oss:harness report dev39" from dev39.json. Do not edit by hand. -->

The product tested with [spinnaker/spinnaker](https://github.com/spinnaker/spinnaker) at `26f6fa2ab56b` (Java, Kotlin, Groovy, TypeScript), which replaces
[Netflix/asgard](https://github.com/Netflix/asgard) (Groovy, GSP). How it is done: [README](../README.md).

0 pages pass, 10 were repaired, 0 are blocked, 165 are not checked yet.

| Group | Pages | Routes used | Channels used |
| --- | --- | --- | --- |
| Accounts, organisations, roles and sign-in | 0 of 16 | 70 of 149 | 10 of 16 |
| Connecting code: Git hosts, uploads, templates, specs in a repository | 0 of 12 | 11 of 47 | 2 of 18 |
| Cloud workspaces: chats, terminal, browser, files, AI connections (in depth) | 10 of 10 | 38 of 40 | 260 of 313 |
| What Nexgile knows of the code: index, graph, history, search, owners, findings | 0 of 13 | 1 of 60 | 9 of 9 |
| Writing specs together: documents, designs, contracts, templates, versions, files | 0 of 14 | 10 of 140 | 1 of 10 |
| The agent: Ask the agent, drafting, skills, automations, MCP, questions for people | 0 of 10 | 12 of 124 | 45 of 152 |
| Approval and rules: signatures, publishing, labels, personal data, controls, audit | 0 of 11 | 3 of 96 | 0 of 0 |
| Knowledge: files, document systems, sources, feedback, designs in Figma, old specs | 0 of 17 | 8 of 178 | 0 of 0 |
| From spec to merged code: work items, trackers, cloud runs, pull requests, releases | 0 of 15 | 0 of 110 | 2 of 10 |
| Reading existing code: reverse engineering, features, rules and their evidence | 0 of 13 | 0 of 80 | 0 of 0 |
| Replacing an old system: batch jobs, lost programs, parity, data, switch-over | 0 of 12 | 0 of 110 | 0 of 0 |
| Several projects and products: programmes, requests, forks, variants, places, goals | 0 of 9 | 1 of 86 | 0 of 0 |
| Test cases, test runs and bugs; plans, limits, operation of the cloud | 0 of 7 | 7 of 72 | 0 of 0 |
| The desktop app and what it shares with the web app: editor, artifacts, pages, settings | 0 of 16 | 0 of 0 | 46 of 122 |

## Cloud workspaces: chats, terminal, browser, files, AI connections

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/workspaces-and-runners](../../../../docs/cloud/workspaces-and-runners.md) | fixed (#1111, `d99558c24`) | By hand: made, sized, stopped, slept, woken, crashed, filled the disk of and deleted workspaces; one shared with a viewer and an editor; egress rules; builds with Gradle, npm, pip and uv. 115 integration tests, 147 runner test files. Fixed among others: size and settings could not be chosen, projects could not be built, a stopped workspace's gateway stayed. Not checked: Fly.io and Kubernetes hosts |
| [cloud/working-in-a-workspace](../../../../docs/cloud/working-in-a-workspace.md) | fixed (#1111, `f7fe332d1`) | Every chat tool, questions, approvals, modes, threads with worktrees, coordinator, check and second opinion, workflows, board, hooks, permissions, trust, memory, debugger, Office previews, code context, long and archived chats, search, on a phone too. Several people at once. More than 60 repairs. Not checked: background shells of a Claude connection (its key may not be typed) |
| [cloud/browser-and-terminal](../../../../docs/cloud/browser-and-terminal.md) | fixed (#1111, `803729e40`) | Terminal (200,000 lines, paste over 64 KB, emoji, kill, viewer), browser panel (picker, console, network, recording, replay, test accounts, saved secrets, sites, sign-ins, refused addresses), a recorded test and a thread's journey with its video. Fixed: secrets in accounts, repository's browser file in subfolders, refused address, stopped command |
| [cloud/files-in-the-browser](../../../../docs/cloud/files-in-the-browser.md) | fixed (#1111, `787c14d1f`) | Explorer, editor, Quick Open, search and replace, diffs, uploads and downloads, files that are not UTF-8, a crash during an upload, drafts with files after a reload, Office and picture previews. Fixed: characters lost in files that are not UTF-8, unsaved changes dropped, Retry after a crash, Word previews that left parts out |
| [cloud/features-in-the-browser](../../../../docs/cloud/features-in-the-browser.md) | fixed (#1111, `ada811381`) | Compared the table with the web app and used by hand the channels of part 3 that answer in a browser; the others are listed as unreachable with their reason. Fixed: desktop words and buttons in the browser (Finder, default app), the trust line, links to settings pages. Not checked: channels only a Claude connection uses |
| [cloud/scheduled-tasks](../../../../docs/cloud/scheduled-tasks.md) | fixed (#1111, `38ba784c5`) | Clock-change nights (02:30 left out in spring, quarter-hourly paused in autumn, next run in the past), access level of a /schedule task; roles, time zone, wake, run now, history, failure, once, delete by hand |
| [cloud/sources](../../../../docs/cloud/sources.md) | fixed (#1111, `2d9e1d58c`) | Catalog, own stdio server in a repository's .nexgile/mcp.json with approval, public API and API with a key, folder sources, viewer and editor rights, OAuth sign-in in e2e. Found: a workspace's secret did not reach a server that asks for it by name; an open chat kept the old server; the page of a source with a short-lived token renewed it without end. |
| [cloud/ai-connections](../../../../docs/cloud/ai-connections.md) | fixed (`3dd95fa68`) | Wrong key at the real DeepSeek (form and chat), read-only list for a viewer, 4 browser tests. Not checked: Bedrock, Foundry and Vertex keys, the sign-ins (not offered) |
| [cloud/organisation-ai](../../../../docs/cloud/organisation-ai.md) | fixed (`3dd95fa68`) | Shared connection with a dead key, last error, model removed during a chat, allowed models, starting permission, no own connections, delete, as a member. Not checked: 51 connections, two admins at once by hand, Nexgile's own model |
| [cloud/secrets-and-keys](../../../../docs/cloud/secrets-and-keys.md) | fixed (#1111, `0df60c848`) | Added, replaced, let expire and deleted organisation and workspace secrets by hand; a workspace's own value won; editors and viewers were kept out. A command that printed a secret put its value into the chat and to the AI provider: masked now. |

## Not reachable on a local stack

| Route or channel | Why |
| --- | --- |
| `LLM_Connection:setWorkspaceDefault` | The client has a method for it, but no page of the web app calls it. |
| `ai.hostedModel.put` | Nexgile's own model is not configured on a local stack: called as the owner it answers 404 'not offered to this organisation', as editor and viewer 403, as another organisation's owner 404. |
| `browser-empty-state:launch` | It places or shows the desktop app's own browser window; the web app draws the runner's live picture and has no such window. |
| `browser-pane:click` | No client calls it: the agent's own browser tool works on the runner without this channel, and the web app has no method for it. |
| `browser-pane:dock` | It places or shows the desktop app's own browser window; the web app draws the runner's live picture and has no such window. |
| `browser-pane:fill` | No client calls it: the agent's own browser tool works on the runner without this channel, and the web app has no method for it. |
| `browser-pane:focus` | It places or shows the desktop app's own browser window; the web app draws the runner's live picture and has no such window. |
| `browser-pane:screenshot` | No client calls it: the agent's own browser tool works on the runner without this channel, and the web app has no method for it. |
| `browser-pane:scroll` | No client calls it: the agent's own browser tool works on the runner without this channel, and the web app has no method for it. |
| `browser-pane:select` | No client calls it: the agent's own browser tool works on the runner without this channel, and the web app has no method for it. |
| `browser-pane:snapshot` | No client calls it: the agent's own browser tool works on the runner without this channel, and the web app has no method for it. |
| `browser-pane:undock` | It places or shows the desktop app's own browser window; the web app draws the runner's live picture and has no such window. |
| `chatgpt:cancelOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: the page does not show it. |
| `chatgpt:completeOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: the page does not show it. |
| `chatgpt:completeOAuthFromUrl` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: the page does not show it. |
| `chatgpt:getAuthStatus` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: the page does not show it. |
| `chatgpt:logout` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: the page does not show it. |
| `chatgpt:startOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: the page does not show it. |
| `copilot:cancelOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: the page does not show it. |
| `copilot:logout` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: the page does not show it. |
| `copilot:startOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: the page does not show it. |
| `drafts:delete` | The client has a method for it, but no page of the web app calls it. |
| `drafts:get` | The client has a method for it, but no page of the web app calls it. |
| `file:exists` | The client has a method for it, but no page of the web app calls it. |
| `file:readAttachment` | The client has a method for it, but no page of the web app calls it. |
| `file:readUserAttachment` | A browser gives no path of a picked file: the draft keeps the file's bytes, so nothing asks for its path again (tried with a picture and a Word file over a reload). |
| `oauth:complete` | The app has no method for it: it is for other clients of the runner. |
| `pi:getApiKeyProviders` | The client has a method for it, but no page of the web app calls it. |
| `projects:deleteAsset` | The client has a method for it, but no page of the web app calls it. |
| `projects:listAssets` | The client has a method for it, but no page of the web app calls it. |
| `projects:uploadAsset` | The client has a method for it, but no page of the web app calls it. |
| `resources:export` | Send to workspace needs a second workspace in the same window; the web app opens one workspace, so its menu does not offer it. |
| `resources:import` | Send to workspace needs a second workspace in the same window; the web app opens one workspace, so its menu does not offer it. |
| `server:getActiveSessions` | The app has no method for it: it is for other clients of the runner. |
| `server:getHealth` | The app has no method for it: it is for other clients of the runner. |
| `server:getStatus` | The app has no method for it: it is for other clients of the runner. |
| `server:getWorkspaces` | The app has no method for it: it is for other clients of the runner. |
| `session:getModel` | The client has a method for it, but no page of the web app calls it. |
| `sessions:export` | The client has a method for it, but no page of the web app calls it. |
| `sessions:getBackgroundTaskOutput` | Only a chat with a Claude connection has background commands and tasks with a chip; with DeepSeek they run in the terminal panel, and a Claude key may not be typed here. |
| `sessions:getMetadata` | Only the desktop's companion window (Crafty) calls it. |
| `sessions:getNotes` | The client has a method for it, but no page of the web app calls it. |
| `sessions:import` | The client has a method for it, but no page of the web app calls it. |
| `sessions:killShell` | The app has no method for it: it is for other clients of the runner. |
| `sessions:setNotes` | The client has a method for it, but no page of the web app calls it. |
| `sessions:stopBackgroundTask` | Only a chat with a Claude connection has background commands and tasks with a chip; with DeepSeek they run in the terminal panel, and a Claude key may not be typed here. |
| `shell:openFile` | The browser answers it itself (a download, a new tab, the path shown), so the call never leaves the page. |
| `shell:openUrl` | The browser answers it itself (a download, a new tab, the path shown), so the call never leaves the page. |
| `shell:showInFolder` | The browser answers it itself (a download, a new tab, the path shown), so the call never leaves the page. |
| `system:versions` | The client has a method for it, but no page of the web app calls it. |
| `tasks:list` | The client has a method for it, but no page of the web app calls it. |
| `tasks:validate` | The client has a method for it, but no page of the web app calls it. |
| `window:getMode` | The browser answers it itself (a download, a new tab, the path shown), so the call never leaves the page. |
| `window:getWorkspace` | The browser answers it itself (a download, a new tab, the path shown), so the call never leaves the page. |
| `workspaces.rpc` | The WebSocket of an open workspace: it carried every chat, terminal and file of this test, but a socket upgrade is not written as a request line, so the count stays 0. |
