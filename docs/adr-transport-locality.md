# Transport locality: where each RPC channel runs

The app's screens talk to the engine (server-core) over RPC channels (`packages/shared/src/protocol/channels.ts`, `RPC_CHANNELS`). The same screens run in three places: the desktop app with its own engine, a desktop app talking to another machine's engine, and the web app talking to a workspace's cloud runner. Three lists say where each channel may run. This page explains them; the code comments in `packages/server-core/src/transport/capabilities.ts`, `packages/server-core/src/transport/browser-capability.ts` and `packages/server-core/src/sessions/RemoteBrowserPaneManager.ts` point here.

## LOCAL_ONLY and REMOTE_ELIGIBLE

`packages/shared/src/protocol/routing.ts` puts every channel in exactly one of two sets:

- **LOCAL_ONLY** (`LOCAL_ONLY_CHANNELS`): needs the computer the app runs on, so it always goes to the desktop app's own engine, even when the workspace is on another machine. Today that is the workspace list itself (`workspaces:get`, `workspaces:create`), whose paths are this computer's.
- **REMOTE_ELIGIBLE** (`REMOTE_ELIGIBLE_CHANNELS`): workspace content (chats, files, settings, artifacts, threads and the rest), answered by whichever engine owns the workspace.

`packages/shared/src/protocol/__tests__/routing.test.ts` fails when a channel is in neither set or in both. The sets were written for the hybrid transport of the upstream project, where a desktop app could open a workspace on another machine. This product removed remote workspaces from the desktop app (issue #7, `apps/electron/src/main/removed-surfaces.ts`), so the sets are kept classified but no desktop route reads them today. Opening a cloud workspace from the desktop app is decided below.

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

The cloud adds a third question: in a workspace hosted on a cloud runner, who answers each channel, and which workspace role may call it. `packages/shared/src/protocol/cloud-availability.ts` (`CLOUD_CHANNELS`) answers it for every channel, written out by name:

- `host`: `runner` (the workspace's cloud runner), `web` (the web app in the browser), `platform` (platform-api) or `none` (not offered, with the reason in `note`).
- `status`: `available`, or `planned` with the plan issue that delivers it.
- `minRole`: the lowest role (`viewer`, `editor`, `owner`) that may call it, or `callers: 'platform'` for channels only platform services call.
- `kind`: `invoke` (a client calls it) or `push` (the server sends it).

The table is enforced, not advice. The runner's channel guard (`apps/cloud-runner/src/channel-guard.ts`) refuses every call that is not `runner` + `available`, with `NOT_OFFERED_IN_CLOUD`, and every call below the entry's role, with `FORBIDDEN_ROLE`, before any handler runs; a channel the runner has no handler for answers `CHANNEL_NOT_FOUND`. The web app reads the same table to hide or replace what is not offered (WEB-02), and platform-api's gateway may refuse early with it (PLT-08). `CLOUD_CLIENT_CAPABILITIES` in the same file says which client capabilities the web app provides (all but `client:browser:invoke`; the runner's browser is its own, RUN-06).

Three tests make every new channel a reviewed decision: `packages/shared/src/protocol/__tests__/cloud-availability.test.ts` (every channel has one entry), `scripts/__tests__/cloud-availability-kinds.test.ts` (each entry's kind matches how the app uses the channel) and `apps/cloud-runner/src/__tests__/channel-coverage.test.ts` (the runner's handlers and the table agree). `docs/cloud-features.md` is generated from the table (`bun run scripts/cloud-availability/render-docs.ts`), and `bun run scripts/cloud-availability/draft.ts --report` prints the counts per host and status.

The desktop app does not read the cloud table: its own engine answers every channel as before.

How the three lists relate:

| | LOCAL_ONLY / REMOTE_ELIGIBLE | Client capabilities | Cloud table |
| --- | --- | --- | --- |
| Question | Which engine answers this channel? | What may the engine ask the person's device to do? | In a cloud workspace, who answers this channel and who may call it? |
| Where | `protocol/routing.ts` | `server-core/src/transport/capabilities.ts` | `protocol/cloud-availability.ts` |
| Read by | `routing.test.ts` (no desktop route today) | server-core handlers, clients' handshakes | the cloud runner's guard, the web app, platform-api |

## Desktop opening a cloud workspace

HND-05 decides this: how the desktop app connects to a cloud workspace (with a token), which of its own capabilities it then offers the runner (HND-05 step 9 proposes keeping `client:browser:invoke`), and how LOCAL_ONLY channels behave there. Until it does, `CLOUD_CLIENT_CAPABILITIES` keeps `providedBy` to `'web' | 'none'`.
