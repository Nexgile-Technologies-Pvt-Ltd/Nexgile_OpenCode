# Transport locality: where each RPC channel runs

The app's screens talk to the engine (server-core) over RPC channels (`packages/protocol/src/channels.ts`, `RPC_CHANNELS`). The same screens run in three places: the desktop app with its own engine, a desktop app talking to another machine's engine, and the web app talking to a workspace's cloud runner. Three lists say where each channel may run. This page explains them; the code comments in `packages/server-core/src/transport/capabilities.ts`, `packages/server-core/src/transport/browser-capability.ts` and `packages/server-core/src/sessions/RemoteBrowserPaneManager.ts` point here.

## LOCAL_ONLY and REMOTE_ELIGIBLE

`packages/protocol/src/routing.ts` puts every channel in exactly one of two sets:

- **LOCAL_ONLY** (`LOCAL_ONLY_CHANNELS`): needs the computer the app runs on, so it always goes to the desktop app's own engine, even when the workspace is on another machine: the workspace list itself (`workspaces:get`, `workspaces:create`), whose paths are this computer's, its windows, menus and preferences, and the processes it runs (see the table under [Desktop opening a cloud workspace](#desktop-opening-a-cloud-workspace)).
- **REMOTE_ELIGIBLE** (`REMOTE_ELIGIBLE_CHANNELS`): workspace content (chats, files, settings, artifacts, threads and the rest), answered by whichever engine owns the workspace.

`packages/protocol/src/__tests__/routing.test.ts` fails when a channel is in neither set or in both. The sets were written for the hybrid transport of the upstream project, where a desktop app could open a workspace on another machine. This product removed remote workspaces from the desktop app (issue #7, `apps/electron/src/main/removed-surfaces.ts`); the desktop's routed client reads them again for the cloud workspaces it opens from Nexgile Cloud (HND-05, below).

## Client capabilities

Some handlers need the person's own device: open a link in their browser, open a file with its application, show a file in its folder, ask a yes or no question, pick files, or drive a browser pane. The engine never does these itself when it is not on that device. It asks the connected client over the same WebSocket (`server.invokeClient`), by a named capability the client announced in its handshake (`clientCapabilities`):

| Capability | What the client does |
| --- | --- |
| `client:openExternal` | Opens a link in the person's browser. |
| `client:openPath` | Opens a file with its application. |
| `client:showItemInFolder` | Shows a file in its folder. |
| `client:confirmDialog` | Asks a question and answers with the button pressed. |
| `client:openFileDialog` | Lets the person pick files or a folder. |
| `client:browser:invoke` | Drives the desktop app's browser pane for an agent on another machine (`browser-capability.ts`, `RemoteBrowserPaneManager.ts`). |

The desktop app announces all of them (`LOCAL_CLIENT_CAPABILITIES`). A client without one gets a typed error from the handler, never a silent failure: `invokeClient` rejects with `CAPABILITY_UNAVAILABLE` (not announced), `CLIENT_DISCONNECTED` (the client went away) or `CLIENT_REQUEST_TIMEOUT` (no answer in time), and the helpers in `capabilities.ts` pass that code on, so the person sees words such as "Failed to open URL: …" and the caller can tell the cases apart (RUN-10 step 5).

## The cloud table

The cloud adds a third question: in a workspace hosted on a cloud runner, who answers each channel, and which workspace role may call it. `packages/protocol/src/cloud-availability.ts` (`CLOUD_CHANNELS`) answers it for every channel, written out by name:

- `host`: `runner` (the workspace's cloud runner), `web` (the web app in the browser), `platform` (platform-api) or `none` (not offered, with the reason in `note`).
- `status`: `available`, or `planned` with the plan issue that delivers it.
- `minRole`: the lowest role (`viewer`, `editor`, `owner`) that may call it, or `callers: 'platform'` for channels only platform services call.
- `kind`: `invoke` (a client calls it) or `push` (the server sends it).

The table is enforced, not advice. The runner's channel guard (`apps/cloud-runner/src/channel-guard.ts`) refuses every call that is not `runner` + `available`, with `NOT_OFFERED_IN_CLOUD`, and every call below the entry's role, with `FORBIDDEN_ROLE`, before any handler runs; a channel the runner has no handler for answers `CHANNEL_NOT_FOUND`. The web app reads the same table to hide or replace what is not offered (WEB-02), and platform-api's gateway may refuse early with it (PLT-08). `CLOUD_CLIENT_CAPABILITIES` in the same file says which client capabilities the web app provides (all but `client:browser:invoke`; the runner's browser is its own, RUN-06).

Three tests make every new channel a reviewed decision: `packages/protocol/src/__tests__/cloud-availability.test.ts` (every channel has one entry), `scripts/__tests__/cloud-availability-kinds.test.ts` (each entry's kind matches how the app uses the channel) and `apps/cloud-runner/src/__tests__/channel-coverage.test.ts` (the runner's handlers and the table agree). `docs/cloud-features.md` is generated from the table (`bun run scripts/cloud-availability/render-docs.ts`), and `bun run scripts/cloud-availability/draft.ts --report` prints the counts per host and status.

The desktop app reads the cloud table only while a window shows a cloud workspace (below); in a workspace on the computer its own engine answers every channel as before.

How the three lists relate:

| | LOCAL_ONLY / REMOTE_ELIGIBLE | Client capabilities | Cloud table |
| --- | --- | --- | --- |
| Question | Which engine answers this channel? | What may the engine ask the person's device to do? | In a cloud workspace, who answers this channel and who may call it? |
| Where | `protocol/routing.ts` | `server-core/src/transport/capabilities.ts` | `protocol/cloud-availability.ts` |
| Read by | the desktop's routed client (HND-05), `routing.test.ts` | server-core handlers, clients' handshakes | the cloud runner's guard, the web app, platform-api, the desktop's routed client and host capabilities in a cloud workspace |

## Desktop opening a cloud workspace

HND-05 (#470) lets the desktop app open a workspace that runs in Nexgile Cloud (Add workspace → **Open a cloud workspace**). The window then talks to two engines: its own, on this computer, and the workspace's cloud runner, through platform-api's runner gateway.

**Connection.** The workspace entry keeps only its target (`Workspace.cloud`: address, organisation and workspace ids), never a token. The window's `WsRpcClient` for the workspace opens `wss://<address>/api/v1/orgs/<org>/workspaces/<workspace>/rpc?auth=token` (`cloudWorkspaceRpcUrl`) and, before each socket opens, asks the main process for a fresh gateway token (`cloudAccount:getGatewayToken`, LOCAL_ONLY; the computer's cloud account is its only holder). The token travels only in the `handshake` message, never in the URL. The gateway checks it (resource `/gateway`, scope `workspaces:connect`), then authorizes `workspace.connect` for its person exactly as for the web app's cookie connections (`docs/runbooks/gateway-token.md`). The token ends the connection at its expiry (4106), so the routed client opens a new connection 60 seconds before that and swaps it in once connected (make-before-break, as on a workspace switch); the old one drains for 30 seconds. The connection banner words the gateway's closes: 4101 Starting your workspace, 4102 Workspace unavailable, 4105 Too many connections, 4106 Sign in again (or no access, for `access_removed` and `role_changed`).

**Routing** (`packages/app-ui/src/transport/routed-client.ts`, restored from upstream with its differences listed in its header):

1. A LOCAL_ONLY channel goes to the local engine, except the terminal's and folder trust's (`FOLLOWS_CLOUD_WORKSPACE`): both are about the session's folder, so they are answered where it is. In a cloud workspace the terminal is the runner's (RUN-07), and whether the session's folder is trusted is the runner's answer about its checkout, which only an owner trusts, at a commit (RUN-05), as in the web app.
2. Any other channel goes to the runner when the cloud table says `runner` + `available` (`isAvailableOnRunner`).
3. Every other channel answers on the desktop with `NOT_OFFERED_IN_CLOUD` ("Not available in a cloud workspace"), the runner guard's code, and its listeners wait for a workspace on the computer.

The desktop host's capabilities follow the same rule (`createDesktopCapabilities`, `isMethodOfferedInCloud`): in a cloud workspace a method is offered only when its channel stays local or the runner offers it, the flags about this computer (local folders, native dialogs, language servers, debugger, editor extensions, Office add-ins, computer use, the local OAuth callback) are off, and `providerHost` is `cloud`. Nothing in that list is written by hand: it is derived from the two tables (`host.test.ts`, `routed-client.test.ts`).

**The person.** Several people share a cloud workspace, so the screens need to know who the person is (their own messages, reactions, queued words and empty chats against a colleague's) and what their role allows. The web app's page tells the shared screens (`AppHost.memberId`, `workspaceAccess`); on the desktop the gateway names both in its `handshake_ack` (`member`), and the desktop host reads them from the window's connection (`createDesktopMember`). They change with the workspace, so the host says when (`onMemberChanged`). A workspace on this computer has neither: one person has it alone. An older gateway sends no `member`, and the desktop then treats the workspace as before.

The LOCAL_ONLY groups that stay on this computer in a cloud workspace, and why (each group's comment in `packages/protocol/src/routing.ts` says the same):

| Groups | Why they stay on this computer |
| --- | --- |
| `workspaces`, `window`, `menu`, `badge`, `deeplink`, `notification`, `power`, `background`, `update`, `releaseNotes`, `about`, `docs` | The workspace list (its entries and paths are this computer's), the app's windows, menus, dock badge, deep links, OS notifications, power and tray, updates and the app's own documents. |
| `file` (`openDialog`, `readUserAttachment`), `dialog`, `shell`, `system`, `gitbash` | Native dialogs, the OS shell and paths the person picked on this computer; a runner cannot read them. The cloud runner asks for files with its own capability instead (WEB-02). |
| `theme`, `appearance`, `input`, `keybindings`, `editorSettings`, `vscodeImport`, `settings` (browser site policy, approved MCP variables), `privacy`, `telemetry`, `managedSettings`, `onboarding` | Preferences, policies and set-up of this app on this computer, kept in its config folder. |
| `sandbox`, `agentIgnore`, `caching`, `rtk`, `tools`, `output` | Settings and logs of the agents that run on this computer; a cloud workspace's agents follow the runner's own (RUN-11). |
| `browser-pane`, `browser-settings`, `browser-cookies`, `browser-workflow`, `browser-empty-state`, `chrome-browser` | The desktop's own browser and its profile (see the browser boundary below). |
| `debug`, `lsp`, `extensions`, `office` | Processes this computer runs on its own files (debug adapters, language servers, the extension host, the Office bridge). Their flags are off in a cloud workspace, so their screens are hidden there. |
| `marketplaces`, `catalog`, `plugins`, `skills`, `specs` (their LOCAL_ONLY channels) | Folders and registries of this computer's config (cloned marketplaces, revealing a folder in the OS). The workspace's own skills, plugins and specs are REMOTE_ELIGIBLE and go to the runner. |
| `account`, `auth`, `audit`, `feedback` | This device's Nexgile account, its native auth dialogs, session exports through a save dialog and in-app feedback. |
| `cloudSpecs`, `cloudAccount`, `workItems` | Nexgile Cloud's sign-in on this computer (its browser, loopback callback and credential store), the gateway tokens it gives, and work items run in this computer's projects (HND-03). |
| `screen`, `phone`, `containers`, `side-services` | A cloud workspace's own screen for programs that are no web page (MCH-7), its phones for the apps that it builds (MCH-8), its Docker and system packages (MCH-5), and the databases beside it (MCH-6). Only the runner answers them; the desktop never sends them. |
| `chatToCloud` | Sending a chat of this computer to a cloud workspace (CLI-5): it reads the chat, its changes and the sign-in that are here. |
| `chatToComputer` | Bringing a chat of a cloud workspace to this computer (CLI-6), also from a window of that workspace: it makes the folder and the chat here, with the sign-in that is here. |
| `localFolders` | The folders of this computer that the person's own chats in the cloud may use (CLI-7): which ones, the questions about them and Stop belong to this computer, in whichever window it asks. |
| `allWork` | The list of all work (CLI-8): it joins the chats of this computer with those of the cloud workspaces, with the sign-in that is here. A cloud workspace's runner takes only the answer of a person, from platform-api. |
| `setupImport` (`collectHome`) | Reads the home folder of this computer for **Bring your setup** in a cloud workspace (CLI-9), and takes the keys out before the page sends it. Its other channels go to the workspace that is open. |
| `terminalProgram` | The program for the terminal (CLI-1), which works with the engine of its own computer, and the app that takes the place of that engine. |
| `terminal`, `trust` | Not kept local: they follow the workspace (rule 1). |

**Client capabilities.** The desktop offers the cloud workspace's runner only `client:openExternal` and `client:confirmDialog` (`CLOUD_WORKSPACE_CAPABILITIES` in the preload): a file the runner names is on the runner, so opening it or showing it in a folder of this computer means nothing, and a file pick would have to be uploaded into the workspace as the web app does (WEB-02 step 4), which the desktop does not do. The gateway's handshake rewrite keeps only capabilities `CLOUD_CLIENT_CAPABILITIES` marks `providedBy: 'web'`, so this needs no change to PLT-08 or to that table.

**Browser boundary** (HND-05 step 9). A cloud session opened from the desktop uses RUN-06's headless browser in the runner, exactly as a web session does: the agent's browser tools run there, and the session's browser panel shows that browser. The desktop's own browser pane stays local-only: its channels are LOCAL_ONLY, the desktop does not offer `client:browser:invoke` to a runner, and `CLOUD_CLIENT_CAPABILITIES` keeps `providedBy` to `'web' | 'none'`. A later option, not built: a cloud session started from the desktop drives the desktop's browser pane through `RemoteBrowserPaneManager` and `client:browser:invoke`, and a session started from the web keeps RUN-06's browser, the runner choosing by the client that started the session. That needs PLT-08's rewrite to pass `client:browser:invoke` for the desktop's token connections and RUN-10's table to say the desktop provides it, both agreed with their owners first; it stays an open question on the epic (#375).
