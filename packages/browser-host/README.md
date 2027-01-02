# @nexgile/browser-host

**Product:** Cloud (product 2)

The agent's browser tools on headless Chromium, for cloud runners (RUN-06, #466).

`HeadlessBrowserPaneManager` implements server-core's `IBrowserPaneManager`, the interface the
desktop's browser panel implements, so a session in a cloud runner gets the same `browser_tool`
(snapshot with `@eN` refs, click, fill, type, keys, scroll, drag, upload, evaluate, screenshots,
console and network logs, waits, downloads, device emulation, routes, the accessibility check) with
the same answers. The page work is server-core's `BrowserCDP` (`@nexgile/server-core/browser`),
which the desktop uses too: here it runs on Playwright's CDP session of each page
(`playwright-target.ts`), there on Electron's `webContents.debugger`.

The package never imports `electron`, `apps/*` or `packages/db` (a test checks the import
specifiers).

## Status

| Milestone | What | State |
|---|---|---|
| M1 | `BrowserCDP` moved into server-core behind `CdpTarget`; the desktop re-exports it | on main |
| M2 | This package: the manager on headless Chromium, tested against a fixture site on 127.0.0.1 | on main |
| M3 | The network modes and the browser proxy, the site rules, the runner install (`apps/cloud-runner/src/browser.ts`), limits, the kill switch's hook and the counters | on main |
| RUN-14 | The Browser panel in the cloud: the panel's channels (server-core `handlers/rpc/browser-pane.ts`), the live view, take-over, page cards and the panel tools, served by the runner through RUN-10's guard | on main; the switched-off answers wait on RUN-08 |
| RUN-15 | Artifact hosts: the render check, the drawn exports, `export:printHtmlToPdf` and the posters of artifacts and pages on sealed pages (see "Artifact hosts") | on main |
| RUN-18 | Settings > Browser with roles, test accounts typed by name, saved sign-ins, GIF and video recordings, traces and recorded workflows (see "Test accounts, sign-ins, recordings and workflows") | on main |

What the agent's browser does in the cloud is the desktop's `browser_tool`; what it cannot do yet
is in the method table below. The runner sets it up (`createHeadlessBrowserHost`); a test or
another host builds a `HeadlessBrowserPaneManager` with a `BrowserNetwork`, a `SitePolicySource`
and a config folder.

## How it works

- **One Chromium per runner** (`chromium.ts`), started on the first browser call and shared by
  every browser; closed when no page has been open for `CHROMIUM_IDLE_CLOSE_MS` (10 min).
  Chromium's own sandbox is always asked for (`chromiumSandbox: true`); nothing in the package
  can turn it off. The runner's shutdown closes it (`handleSIGTERM: false`). WebRTC is kept to the
  proxy (`--force-webrtc-ip-handling-policy=disable_non_proxied_udp`), and letters have no coloured edges
  (`--disable-lcd-text`), so that one page gives one picture on every machine. More than 3 crashes in
  10 minutes pause browser calls for 5 minutes with a message that says so. Under Bun the host
  keeps every child started with extra pipes reachable (`keepBunChildPipes`): Bun 1.3.10 closes an
  ended Chromium's pipe numbers (fd 3 and 4, Playwright's) a second time when it garbage-collects
  the child, and by then the number may be the browser proxy's listener (every page then fails
  with ERR_PROXY_CONNECTION_FAILED) or a newer Chromium's pipe (about the 23rd start in one process
  hung for Playwright's 3-minute launch timeout). `host-parts.test.ts` checks the second close
  itself and `limits.integration.test.ts` starts Chromium 40 times in one `bun` process.
- **A browser per chat and browser session**, never shared between chats: each is a browser
  context of its own. A chat's `main` session keeps its member's profile (cookies and local
  storage) at `<config>/browser/profiles/<member sub>/main/storage.json`, saved every 60 s and when
  it closes; a session nobody started (a scheduled task) uses `profiles/workspace/main`. Named
  sessions (BRW-02) live in memory only, as on desktop, and so does the browser of a test run by the agent,
  which starts empty (server-core's `browser/own-storage.ts`).
- **Pages are parked** after 10 minutes without use (the context closes, the profile is saved) and
  open again where they were on the next call.
- **Every request is checked** before it leaves (`BrowserNetwork.check`): pages, frames,
  sub-resources and WebSockets through Playwright's routes, redirects in the request event (which
  Playwright's route handler never sees), and below the page by the proxy every request goes to
  (`proxiedNetwork`, with `<-loopback>` so loopback addresses reach the proxy too) or, in loopback
  test mode, by name rules (`chromiumArgs`). Only `http:` and `https:` pages open. Service workers
  are off. See "Network" below.
- **Site rules** (`site-policy.ts`): Settings' allow-list and block-list (config.json
  `browserSitePolicy`) and the approved rules of the project's `.nexgile/browser.json`, compiled
  with the desktop's `compileBrowserSitePolicy` and read again when either file (or an approval)
  changes. They decide which pages and frames open: `navigate` answers the desktop's
  `SitePolicyBlockedError` text ("Navigation to … was refused: …") before Chromium is asked; a link
  or a script that opens a refused page gets the desktop's "Site blocked" page (server-core
  `browser/site-blocked.ts`) and the site is never asked; a refused frame stays empty; a redirect to
  a refused site (Chromium follows it before any check can stop it) is replaced with "Site blocked"
  as it commits, and `navigate` answers the refusal. A page that the lists refuse once it is open
  shows "Site blocked" on its next call. The project folder comes from the host's `projectFolderOf`
  (the runner's: the session's working directory inside its workspace).
- **Files given to a page** (`upload`, `drop`) pass server-core's `validateFilePath` and the
  cloud's own refusals (`uploads.ts`), by the path given and by the real file a link leads to: the
  runner's files (`/proc`, `/sys`, `/run/nexgile`, the config folder outside the workspace root,
  `~/.claude`) and keys or tool credentials (`id_rsa`, `.netrc`, `.npmrc`, `.aws/`, `.kube/`,
  `.docker/`, `.p12`, `.key`…). A refusal says "Access denied" and gives the page nothing.
- **Downloads** go to the session folder's `downloads`, as on desktop. Step screenshots go to
  `<config>/browser/artifacts/<owner>/`.
- **One runner, several members** (`chatScoped`): a chat lists and reaches only its own browsers
  (server-core `windowsVisibleTo`), so one member's agent never reads another's signed-in page. The
  member is the session's `startedBy` (the principal that created it through RPC).

## Network

The runner gives the host one of these (`apps/cloud-runner/src/browser.ts`, README "The agent's
browser" there):

| Runner | `BrowserNetwork` | What the browser reaches |
|---|---|---|
| A gateway (`HTTPS_PROXY`), `allowlist` mode (the default) | `proxiedNetwork` to the runner's browser proxy, which goes on to RUN-09's gateway | the workspace allow-list on ports 80 and 443, as agent commands do; the gateway logs each decision |
| A gateway, `public` mode (only with `NEXGILE_EGRESS_BROWSE_APPROVED=D12`) | the same, to the gateway's `browse` listener with its secret | public hosts on 80 and 443 |
| `dev` mode without a gateway | the browser proxy connects itself | `NEXGILE_EGRESS_ALLOWED_DOMAINS` (else RUN-09's starting list; any public host in `public` mode), each name resolved and a private answer refused |
| `platform` mode without a gateway | `noNetwork()` | nothing: "The browser has no network gateway in this workspace." |
| Tests | `loopbackOnlyNetwork()` | 127.0.0.1 only |

In every mode the runner refuses first, before any gateway: other schemes, ports other than 80 and
443, `localhost`, and loopback, private, link-local or metadata addresses typed in (each in well
under 2 s, with the address in the error). The browser proxy listens on 127.0.0.1 and asks for a
credential made at start that only Chromium is given (`407` otherwise), so an agent command that
finds its port gets nothing. When the gateway refuses a host, the navigation's error names the host
and the gateway's reason (`X-Nexgile-Egress-Reason`, kept for a minute). Refusals are counted by
reason and logged with the host only, never a path or a query.

## Limits

`BROWSER_LIMITS` (RUN-06 step 9, Proposed), each overridable with the `limits` option:

| Limit | Value | When it is reached |
|---|---|---|
| Pages open at once on the runner | 4 | the least recently used page that is not busy closes for a while (its context closes, the profile is saved) and opens again where it was on its next call; both chats' next results say so |
| Browsers (named sessions) per chat | 8 | the chat's least recently used browser closes, and the new one's next result names it |
| Bytes per download | 1 GiB | the download is cancelled (its size is looked at every 200 ms and once more when it ends), its partial file deleted, and the agent told "Download too large: …" |
| Bytes of downloads per session folder | 5 GiB | the same, counting what the folder already holds and the other downloads under way |
| A screenshot | 1280 x 4000 CSS pixels | a full-page screenshot is taken in parts |

Chromium's processes run under RUN-09's process controls through the runner's wrapper
(`apps/cloud-runner/bin/chromium`, `/opt/nexgile/libexec/chromium` in the image: `limit-run`, then the
real binary): nice 10 and the commands' process cap. Chromium sets its own OOM scores: its renderers,
where a page's memory is, get 200 to 1000, and its browser process writes its own back to 0
(infra/runner/security/README.md, "Processes").

## Kill switch

`isSwitchedOff` (on the runner, RUN-08's `isFeatureDisabled('cloud.browser_tool')`): while it
answers true every call that needs a page answers "The browser is switched off for this workspace
right now.", open pages end with reason `lost` and Chromium closes. It is read on every call and
every `SWITCH_CHECK_INTERVAL_MS` (10 s) while the host sweeps, so it takes effect within one
heartbeat (30 s) even with no call; the runner also calls `applySwitch()` as soon as a heartbeat's
answer changes the list. Switched on again, the next call starts Chromium. A switch that throws is
read as off (calls go ahead).

## Counters

`BrowserMetrics` (`metrics.ts`), with `instrumentBrowserManager` counting each call: what RUN-12
exports as `runner_browser_calls_total{method,result}`, `runner_browser_call_seconds{method}`,
`runner_browser_crashes_total`, `runner_browser_live_sessions` and
`runner_browser_refused_total{reason}` (`private_address`, `not_allowed`, `site_policy`, `port`,
`no_gateway`, plus `scheme`, `unresolved`, `limit` and `gateway`). They are kept in memory; the runner copies them
into its registry before each OTLP export (RUN-12, `snapshot()` and `histograms()`), and `prometheusText()` gives them
in Prometheus' text format. No label holds a URL.

## Methods

Every method of `IBrowserPaneManager` (server-core `handlers/browser-pane-manager-interface.ts`):

| Methods | Here |
|---|---|
| `setSessionPathResolver`, `getOrCreateForSession(Async)`, `createForSession(Async)`, `getInstance(Async)`, `listInstances(Async)`, `bindSession`, `unbindAllForSession`, `destroyInstance`, `destroyForSession`, `takeBrowserSessionEndAsync` | implemented |
| `navigate`, `goBack`, `goForward`, `getAccessibilitySnapshot`, `clickElement`, `clickAtCoordinates`, `drag`, `fillElement`, `typeText`, `selectOption`, `scroll`, `sendKey`, `uploadFile`, `evaluate`, `setClipboard`, `getClipboard`, `windowResize`, `waitFor` | implemented |
| `screenshot`, `screenshotRegion`, `getConsoleLogs`, `getNetworkLogs`, `getDownloads`, `detectSecurityChallenge`, `takePageHealthAsync`, `browserStepAsync`, `browserPageToolAsync`, `browserEmulationAsync` | implemented |
| `setAgentControl`, `clearAgentControl`, `clearAgentControlForInstance`, `clearVisualsForSession`, `hide` | kept as the agent's intent for RUN-14's live view; nothing to show |
| `focus`, `focusBoundForSession(Async)` | answers that the cloud browser has no window |
| `browserTakeoverAsync`, `handBackBrowserForSession`, `endTakeoverRequestsForSession`, `pageCardsAsync` | implemented (RUN-14): a member has the browser (`takeover.ts`, `pause.ts`); page cards (`page-cards.ts`) |
| `browserRecordingAsync` (`recording.ts`, `tracing.ts`), test accounts typed by name (`secrets.ts`), `redactBrowserSecretsAsync` | implemented (RUN-18) |
| The person's own Chrome, cookie import, computer use | not offered in the cloud (RUN-10) |

And every method of the Browser panel's `IBrowserPanelHost` (server-core
`handlers/browser-panel-host-interface.ts`), with the live view's `IBrowserLiveViewHost`, RUN-14:

| Methods | Here |
|---|---|
| `createInstance`, `closeBrowserSession`, `takeoverPanelAction`, `answerPageCard`, `getDiagnostics`, `clearDiagnostics`, `getSteps`, `openStepArtifact`, `pickElement`, `cancelPick`, `elementAt`, `captureForAnnotate`, `reload`, `stop`, `handleEmptyStateLaunchFromRenderer`, `onStateChange`, `onRemoved`, `onInteracted`, `checkPanelCall` | implemented |
| `watch`, `unwatch`, `frameAck`, `panelInput`, `setViewSize`, `releaseClient`, `onFrame` | implemented (`live-view.ts`, `panel-input.ts`) |
| `dock`, `undock` | do nothing: there is no window |
| `signInAction`, `panelRecording`, and the runner's `workflowContents` for the workflow recorder | implemented (RUN-18): `sign-ins.ts`, `recording.ts`, `workflow-contents.ts` |

Who may do what (`takeover.ts`): a member takes the browser with Take over, or takes the agent's
request or security check, which waits with no holder until someone does; while someone has it the
agent's calls wait. Another member is refused (`FORBIDDEN_ROLE`) unless they are the workspace's
owner, who is handed it. Only the holder or the owner gives it back; the holder's panel closing, a
chat message and 10 minutes without input do too, and stopping the turn ends the agent's request.
Input and the panel's own page calls come only from the holder, or from the member who opened a
manual browser while nobody has it (`checkPanelCall` for the panel's channels). While a member has
it after a request or a security check, only they get its frames and pictures. A viewer watches only.

## Live view

The contract the web app's Browser panel (WEB-08) is built on. The runner serves every channel below
through RUN-10's guard; the desktop never sends them (they are local-only there, and its panel is a
native view). The limits are `BROWSER_LIVE_VIEW_LIMITS` and the runner's words
`BROWSER_LIVE_VIEW_MESSAGES` (`@nexgile/shared/protocol/browser-live-view`); the shapes are in
`@nexgile/shared/protocol` (`BrowserPanelInput`, `BrowserPanelFrame` and the rest).

The order of calls:

1. `browser-pane:list` gives every browser of the runner (`BrowserInstanceInfo[]`). After it,
   `browser-pane:state-changed` (one browser's state), `browser-pane:removed` (its id, and `lost` when nobody closed it) and
   `browser-pane:interacted` go to every client of the runner. The state is the source of the URL,
   title, loading, who has the browser (`takeover.holder`: `sub` and display name), the agent's
   request or security check waiting for a member (`takeover` with no holder), Pause, the open page
   card (`pageCard`), the issue and step counts.
2. `browser-pane:watch(id, { maxWidth?, maxHeight? })` answers `{ ok: true, width, height }`, the size
   of the frames from now on, and opens the browser's page when it was parked. Frames are at most
   1280 x 800 (turned for a portrait page), smaller when asked.
3. `browser-pane:frame(id, { seq, data, width, height, at })` is pushed to that client only: a JPEG
   (quality 60) in base64, its size in pixels, and when Chromium captured it. The next frame comes
   only after `browser-pane:frame-ack(id, seq)` with that `seq`; frames in between are dropped, never
   queued, so a slow tab never builds up memory. At most 10 frames a second to a watcher, 2 a second
   to each when 20 or more watch one browser. An ack for another `seq` or browser is ignored. When
   every watcher has left a frame unacknowledged for 2 s (`STALLED_PAUSE_MS`) while the page paints,
   the screencast stops; the next ack gets the newest frame at once and starts it again.
4. `browser-pane:input(id, event | event[])` sends a person's mouse, wheel, keys and text, in the
   frame's pixels (the runner scales them to the page and keeps them inside it). Batch what one
   animation frame gathers into one call: at most 50 events, applied in order with no other client's
   events between them. The answer is `{ accepted, applied, reason? }`: `applied` events went to the
   page before a refusal. Paste from the person's computer is a `text` event.
5. `browser-pane:set-view-size(id, { width, height })` sets the page's size, kept within 320 x 240 and
   1920 x 1200 (1280 x 800 at first), and answers the size applied; the next frame has it, and the
   agent's next browser result says a person changed it. Frames Chromium captures while the page is
   resized are dropped, and the screencast starts again once the page has painted at the new size
   (two animation frames, at most 500 ms): in the runner's full Chromium the first frame after a
   resize could show the old size, cut. The agent's window size and device do the same. A frame
   whose picture does not have the shape of the page it shows (Chromium cut it, more often under
   load), or that was made for the screencast's box before, is not sent, and the screencast starts
   again 100 ms later for a whole one, at most 3 times in a row (`frameFault`).
6. `browser-pane:unwatch(id)` ends the client's frames. A client that disconnects is taken off every
   watch list. The screencast stops 5 s after the last watcher leaves (one who comes back sooner
   reuses it); nobody watching, nothing is captured.

Refusals:

| Case | Answer |
|---|---|
| Input from anyone but the member who has the browser (or who opened this manual one while nobody has it) | `{ accepted: false, applied: 0, reason: 'not-holder' }` |
| More than 50 events in one call, or more than 200 a second from one client | `reason: 'rate'`; the events that fit are applied and counted in `applied` |
| A `text` of more than 10,000 characters, a `key` or `code` of more than 32 | `reason: 'too-large'`, `applied: 0`, nothing applied |
| An unknown `kind` or action, a coordinate that is not a number | `reason: 'invalid'`, `applied: 0` |
| Input for a browser that is gone | `reason: 'unknown-instance'`; `watch` and `set-view-size` throw "This browser is no longer open." |
| Input while the page shows an alert, confirm, prompt or leave-page dialog | `reason: 'dialog-open'`, nothing sent; the dialog is the browser's `pageCard`, answered with `browser-pane:answer-page-card`. A click that opens one answers at once with `dialog-open` and that click counted in `applied` (or `accepted` when it was the batch's last event); the events after it are not sent |
| A 51st watcher of one browser, or a client's 5th watched browser | `watch` throws "Too many people are watching this browser." |
| A viewer's `input`, `set-view-size`, `takeover` or any other change | `FORBIDDEN_ROLE` from the guard (input and view size need `editor`; `list`, `watch`, `unwatch`, `frame-ack`, `steps` and `diagnostics` need `viewer`) |
| Another member's view size while one has the browser | `FORBIDDEN_ROLE` naming the holder |
| The kill switch (`cloud.browser_tool`) on | `watch`, `input` and `set-view-size` answer `NOT_OFFERED_IN_CLOUD`; the open browsers are removed and Chromium closes after the heartbeat that lists it (RUN-08) |
| `sign-in`, `record` from a viewer, or from a member while another member has the browser | `FORBIDDEN_ROLE` (both need `editor`, and are checked as input is) |

Who has the browser is in "Who may do what" above. While a member has it after the agent's sign-in
request or security check, only that member's clients get frames (and screenshots, steps, issues
and Annotate pictures); the others keep the state pushes, which name who is signing in, and get
frames again as soon as it is handed back.

What each panel channel does in the cloud: `create` opens a manual browser (a viewer is refused);
`takeover` takes Take over, Give back, Done, Skip, Pause, Step and Resume; `answer-page-card` answers a
dialog, file chooser (files from the session folder or the workspace only), print (Save as PDF to
`<session folder>/downloads`) or field card; `pick-element` picks with the caller's next click in the
live view, `cancel-pick` ends it, `element-at` and `capture-for-annotate` read the page;
`diagnostics`, `clear-diagnostics` and `steps` read RUN-06's buffers; `open-step-artifact` answers the
file's path in the workspace (`{ path }`) for WEB-09 to open; `navigate`, back, forward, reload, stop,
click, fill, select, scroll and evaluate are input and follow its holder rule; `snapshot` and
`screenshot` follow sign-in privacy; `close-session` and `destroy` close it (while a member has it,
only they or the owner); `browser-empty-state:launch` opens an http(s) link in a new browser;
`dock`, `undock` and `focus` resolve and do nothing.

The panel's words for who has the browser are `cloud.browser.*` in `en.json`, named by
`BROWSER_LIVE_VIEW_TEXT`; `browserLiveViewStatus(info, me)` picks the lines for the member looking
(who has it, "View only", whether the agent waits or is paused, the owner's "Take it from …").
Every member who watches sees what the page shows, which can be personal data from the pages the
agent visits: the panel says so once (`cloud.browser.everyoneSees`). Frames are never written to disk,
typed text is never logged, and a log line names a page by its host only.

## Where it differs from the desktop

The desktop's panel has a window and a person beside it; the runner has neither. So:

- `focus` answers that the cloud browser has no window; `hide` does nothing.
- Page dialogs, file choosers, `window.print()` and the native pickers of select, date, time and
  colour fields are page cards, as on desktop (BRW-11): the page waits for the answer from the panel
  or the agent. A file card takes files only from the session folder and the workspace's folders
  (`browse` has no system dialog here: the web app's Browse… opens the person's own chooser, copies the file to
  the workspace's uploads and answers with that path; a folder field is refused); Save as PDF writes
  `<session folder>/downloads`. Popups are closed and the click that opened them says so.
- The clipboard is the browser's own, in memory: a page's `navigator.clipboard` and the agent's
  `clipboard` commands share it, and no other browser on the runner sees it. Chromium's clipboard
  permissions would reach the runner's one system clipboard, which every browser shares, so they are
  not granted.
- Test accounts typed by name read `secret:` values from RUN-04's credential store only: an `env:`
  reference reads the project's `.env.local` and `.env`, never the runner's own environment, and
  `op` or vault references are refused, since they would run in the runner's process.
- A saved sign-in belongs to the workspace, not to one person: every member's new browsers get it.
- Recordings and traces are kept with the chat's step files, outside the workspace's folder; the
  panel copies one into the session folder to open it.

## Test accounts, sign-ins, recordings and workflows

RUN-18 brings the desktop's BRW-08 and BRW-12 and the workflow recorder (issue #76) to the cloud.
The code they share with the desktop moved into server-core and shared in M1 (`browser/typed-secrets.ts`,
`browser/recorder-page.ts`, `browser/workflow-recorder/`, `browser/trace-bundle.ts`, shared
`browser-workflow/`), so both hosts give the same answers.

- **Settings > Browser** (apps/cloud-runner `browser-settings.ts`): server-core's 14 handlers with the
  runner's host. A viewer reads; an editor changes settings, test accounts and sign-ins; only the
  workspace's owner approves the project file (`.nexgile/browser.json` of a connected checkout, which
  must be trusted). Test accounts: a key of 1 to 100 letters, digits, `.`, `-` and `_`, a value of at
  most 4 KiB, at most 200 per workspace, kept only in `credentials.enc`. Audit events
  `browser_secret.set`/`.deleted` and `browser_project_file.approved`/`.revoked` carry the key name or
  the file's path and SHA-256, never a value.
- **Typed by name** (`secrets.ts`): `fill @eN secret:staging-admin` (or the account's fill name) types
  the value only when the project file is approved and unchanged and the page is on that account's
  environment; otherwise nothing is typed and the answer never holds a value. Every value typed this
  way is replaced with `[NAME]` in results, the panel's title and address, the host's log lines,
  recordings' captions and sidecars, and every text file of a trace. Pictures are not redacted: a
  page that prints a typed value on screen shows it in screenshots, frames, recordings and the
  trace's pictures, as on desktop.
- **Saved sign-ins** (`sign-ins.ts`): after a sign-in went through, the panel offers "Remember this
  sign-in". Saved, the environment's cookies and site storage go into the credential store for 30
  days, never for production; a new browser session gets them before the site's scripts run.
- **Recordings** (`recording.ts`): `start-video gif|webm` and the panel's Record take the live view's
  screencast (RUN-14, `BrowserLiveView.tap`) and hand frames to a hidden recorder page with no
  network: 4 frames a second for a GIF and 10 for a WebM by default. Paused while a person has the
  browser (the time is cut), at most 10 minutes or 200 MB. A WebM stopped within about half a second
  has no frame and answers "Nothing was recorded: the page showed no picture." Counted in
  `runner_browser_recordings_total`.
- **Traces** (`tracing.ts`): `start-tracing`/`stop-tracing` write the desktop's bundle (`index.html`,
  `steps.json`, `trace.har`, `console.json`, `screenshots/`). Each step waits for its picture.
- **Workflows** (`workflow-contents.ts`; apps/cloud-runner `browser-workflows.ts`): each member records
  in their own isolated world of the page with the desktop's `WorkflowRecorder` (one per member, so
  two members record at once). Saved as a skill in the runner's workspace, or as a journey test in
  the chat's folder (`e2e/<name>.spec.ts`).
- **Journeys in the sandbox**: `run_journeys` (shared `journeys/run.ts`) reruns Playwright Test
  through RUN-16's command launcher in the runner (purpose `other`, the chat's sandbox, the run
  folder writable), so a journey sees none of the runner's variables or files. Playwright's browsers
  ignore `HTTPS_PROXY`, so the generated config sets `use.proxy` from `NEXGILE_JOURNEY_PROXY` (the
  sandbox's egress proxy) and the journey reaches only the allow-listed hosts and, at `localhost`, the
  workspace's dev servers (apps/cloud-runner README, "Dev servers and the browser", item 8). A project
  without `@playwright/test`, or without its Chromium, reruns with the image's (`NEXGILE_PLAYWRIGHT_DIR`).
  With the sandbox forced and no launcher, nothing runs. The desktop runs journeys as before.

## Artifact hosts

RUN-15 (#461). What the desktop does in hidden Electron windows for artifacts, done here on
**sealed pages** (`sealed.ts`): the render check (`render-check.ts`, `createBrowserRenderChecker`),
the drawn exports, PDF, PNG, drawn SVG and PPTX (`export-host.ts`, `createBrowserVisualExporter`),
the print of a person's own document (`printHtmlToPdf`) and the gallery posters of artifacts and
pages (`thumbnail-capture.ts`, `createBrowserThumbnailCapture`, for server-core's thumbnailers in
`@nexgile/server-core/artifacts/capture/`). The runner installs them with
`apps/cloud-runner/src/artifacts.ts` `installRunnerArtifactHosts`; the desktop keeps its own windows.

**What is sealed.** Artifact pages are code someone else wrote, so a sealed page loads nothing, opens
nothing, shows no dialog and goes nowhere, and it lives only as long as its job:

- a Chromium of its own (RUN-06's `ChromiumHost`: the image's wrapper, the sandbox, the crash loop),
  never the agent's, so the agent's kill switch (`cloud.browser_tool`), idle close and crash loop never
  stop a check, and a page never shares a process with the agent's signed-in profiles. It starts on
  the first job and closes after a minute without one. Its network goes to a proxy nobody can serve,
  loopback included; WebRTC sends nothing that does not go through it;
- each page is a new context: offline, no permissions, no downloads, served once from memory at
  `https://sealed.invalid/<uuid>` with `Content-Security-Policy: sandbox allow-scripts allow-forms` and
  the render check's policy (an opaque origin, nothing from outside the page). Every other request
  and every WebSocket is aborted and kept as a blocked load; a `file:` address is refused by
  Chromium itself and kept too. Pages are never loaded from a `file:` address;
- dialogs answer at once (`NO_DIALOGS_SCRIPT` first in every frame), other pages of the context are
  closed, and a navigation the page starts is refused while the page stays (one started while the
  page loads does not hold the load either); a page that leaves without a request (`about:blank`)
  ends its step.

**Limits.** At most 2 sealed pages at once, one per job, jobs in arrival order; at most 20 render
checks and exports in the queue, running ones included (beyond: "The render check is busy and did
not run." or "Too many exports are running. Try again in a minute."). Posters have their own queue in
the runner (one at a time, at most 100 waiting: the oldest is dropped and drawn again with its next
version) and never count against the 20. Each step has its limit: a render check's 10 s, an export's
drawing 30 s, a print 20 s once its turn comes, a poster 15 s. A page that crashes or a browser that
goes away fails its job with an error naming the step; a page's context is closed when its job ends,
whatever the outcome.

**Posters.** The document (`buildThumbnailHostHtml`'s poster page, or the page a type draws) loads
at 1000 × 625, in the dark scheme when asked (the context's `prefers-color-scheme`, which reaches the
poster page's sandboxed frame), settles 550 ms (Mermaid 1.5 s) and is captured in one DevTools call
as an 800 × 500 JPEG at the desktop's quality. A page's data snapshot reaches its poster as on
desktop; unlike the desktop, a page's poster loads nothing from the network either.

**The print channel.** `export:printHtmlToPdf (html, { cssPageSize? }) → { base64, bytes }`, editor in
RUN-10's table: a string of at most 2 MiB of HTML (`TRANSFER_TOO_LARGE` above), printed on a sealed
page (A4 with 1 cm margins, or the document's `@page` size with `cssPageSize`), the answer at most
one WebSocket message (`TRANSFER_TOO_LARGE` otherwise, with what to do).

**What the runner logs.** One `artifact.job` line per job (`kind` render_check, export or thumbnail;
`type`; `format`; `result`; `reason`, a code; `seconds`), never an artifact's name or content, and
RUN-12's `runner_artifact_jobs_total`, `runner_artifact_job_seconds`,
`runner_artifact_blocked_loads_total` and `runner_artifact_queue_length` (`apps/cloud-runner/README.md`,
"Telemetry").

**Tests.** With a Chromium for `playwright-core` (else each file skips with the reason; as root the
test's launcher starts Chromium unsandboxed and says so):

```bash
cd packages/browser-host
bun test src/__tests__/sealed.test.ts                    # the seal: refusals, dialogs, pop-ups, crashes, the queue
bun test src/__tests__/render-check.integration.test.ts  # the render check on the desktop's fixture apps and the 9 types
bun test src/__tests__/export-host.test.ts               # each of the 17 drawn formats, the prints and their failures
bun test src/__tests__/thumbnail-capture.test.ts         # posters: size, dark, snapshots, sealing, through the thumbnailers
cd ../../apps/cloud-runner
bun test src/__tests__/artifacts.test.ts src/__tests__/artifact-hosts.test.ts   # the print channel, the hooks, the log
bun run ../../infra/runner/artifacts-smoke.ts            # against the runner image (see infra/runner/README.md)
```

## Tests

```bash
cd packages/browser-host
bun test src                 # unit tests, and the integration suite when a Chromium is installed
```

- These need no Chromium: `site-policy.test.ts` (Settings' and the project's site rules),
  `network.test.ts` (schemes, no gateway, the test mode, the proxied mode's credentials and the
  gateway's refusals in the agent's words), `profiles.test.ts` (profile and download files),
  `no-electron.test.ts` (no Electron, desktop or platform import; no `--no-sandbox`),
  `host-parts.test.ts` (the Chromium process with a fake launcher, uploads, emulation, the logs, the
  CDP retry during a navigation) and `manager.test.ts` (the manager's own rules and the counters).
  RUN-14: `live-view.test.ts`, `input-batch.test.ts`, `view-size.test.ts` (the live view),
  `takeover.test.ts` (who has the browser, Pause, the agent waiting through the shared runtime),
  `page-cards.test.ts` (the cards on fakes) and `panel-host.test.ts` (the panel's other channels).
  RUN-18: `secrets.test.ts` (typing by name, its refusals, redaction), `sign-ins.test.ts`,
  `recording.test.ts` (frames, pauses, limits, the recorder page on fakes) and
  `workflow-contents.test.ts` (the adapter's worlds and events on a fake CDP session).
- `manager.integration.test.ts` runs the manager on real Chromium against a `Bun.serve` fixture
  site (every command of the agent's browser tool, the site rules, profiles, a crash).
  `limits.integration.test.ts` does the same for the limits, the download caps, the kill switch and
  the counters, with small limits. `live-view.integration.test.ts` and
  `page-cards.integration.test.ts` (RUN-14) run frames, input, sign-in privacy, the page cards and
  the element picker. `browser-features.integration.test.ts` (RUN-18) types a test account on a
  fixture sign-in form, restores a saved sign-in, records a GIF and a WebM that play in Chromium,
  checks a trace's files and that the recorder page has no network, and saves a recorded workflow as
  a journey that Playwright Test passes. Without a Chromium for `playwright-core` 1.63.0 they are skipped
  with the reason. Chromium's sandbox cannot start as root: run as another user for the sandboxed
  run (the test then also checks that no Chromium process runs with `--no-sandbox`); as root the
  test's own launcher starts it unsandboxed and prints why.
- The runner's side (modes, the browser proxy and its `Proxy-Authorization`, the gateway's refusals,
  Chromium through the wrapper) is tested in `apps/cloud-runner/src/__tests__/browser.test.ts` and
  `browser-host.integration.test.ts`.
- On the runner image: `infra/runner/browser-smoke.sh` (the first acceptance criterion's prompt, the
  refusals, prompt injection with the scripted model, Chromium's processes in the container, and with
  `BROWSER_SMOKE_BENCH=50` the latency bench `infra/runner/browser-bench.ts`), and RUN-09's break-out
  checks 24 (the browser proxy from a Bash command) and 25 (the metadata address and exfil.example).
  RUN-18's `infra/runner/browser-features-smoke.ts` runs Settings > Browser with three roles, a sign-in
  by account name, a GIF, a WebM, a trace, a recorded workflow and `run_journeys` in the chat's
  sandbox. Then it looks for the test account's value in the runner's log, the transcript, the
  platform's events, the state pushes and every file of the volume. `--model deepseek` runs the
  issue's manual check in plain words.
- Journeys in the cloud's sandbox: shared `journeys/__tests__/run-journeys-sandbox.test.ts`.
