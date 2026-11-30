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

What the agent's browser does in the cloud is the desktop's `browser_tool`; what it cannot do yet
is in the method table below. The runner sets it up (`createHeadlessBrowserHost`); a test or
another host builds a `HeadlessBrowserPaneManager` with a `BrowserNetwork`, a `SitePolicySource`
and a config folder.

## How it works

- **One Chromium per runner** (`chromium.ts`), started on the first browser call and shared by
  every browser; closed when no page has been open for `CHROMIUM_IDLE_CLOSE_MS` (10 min).
  Chromium's own sandbox is always asked for (`chromiumSandbox: true`); nothing in the package
  can turn it off. The runner's shutdown closes it (`handleSIGTERM: false`). WebRTC is kept to the
  proxy (`--force-webrtc-ip-handling-policy=disable_non_proxied_udp`). More than 3 crashes in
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
  sessions (BRW-02) live in memory only, as on desktop.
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
| `browserRecordingAsync`, test accounts typed by name, `redactBrowserSecretsAsync` (returns the text as it is) | RUN-18 |
| The person's own Chrome, cookie import, computer use | not offered in the cloud (RUN-10) |

And every method of the Browser panel's `IBrowserPanelHost` (server-core
`handlers/browser-panel-host-interface.ts`), with the live view's `IBrowserLiveViewHost`, RUN-14:

| Methods | Here |
|---|---|
| `createInstance`, `closeBrowserSession`, `takeoverPanelAction`, `answerPageCard`, `getDiagnostics`, `clearDiagnostics`, `getSteps`, `openStepArtifact`, `pickElement`, `cancelPick`, `elementAt`, `captureForAnnotate`, `reload`, `stop`, `handleEmptyStateLaunchFromRenderer`, `onStateChange`, `onRemoved`, `onInteracted`, `checkPanelCall` | implemented |
| `watch`, `unwatch`, `frameAck`, `panelInput`, `setViewSize`, `releaseClient`, `onFrame` | implemented (`live-view.ts`, `panel-input.ts`) |
| `dock`, `undock` | do nothing: there is no window |
| `signInAction`, `panelRecording` | `NOT_OFFERED_IN_CLOUD` until RUN-18 |

Who may do what (`takeover.ts`): a member takes the browser with Take over, or takes the agent's
request or security check, which waits with no holder until someone does; while someone has it the
agent's calls wait. Another member is refused (`FORBIDDEN_ROLE`) unless they are the workspace's
owner, who is handed it. Only the holder or the owner gives it back; the holder's panel closing, a
chat message and 10 minutes without input do too, and stopping the turn ends the agent's request.
Input and the panel's own page calls come only from the holder, or from the member who opened a
manual browser while nobody has it (`checkPanelCall` for the panel's channels). While a member has
it after a request or a security check, only they get its frames and pictures. A viewer watches only.

## Where it differs from the desktop

The desktop's panel has a window and a person beside it; the runner has neither. So:

- `focus` answers that the cloud browser has no window; `hide` does nothing.
- Page dialogs, file choosers, `window.print()` and the native pickers of select, date, time and
  colour fields are page cards, as on desktop (BRW-11): the page waits for the answer from the panel
  or the agent. A file card takes files only from the session folder and the workspace's folders
  (Browse… has no system dialog here, a folder field is refused); Save as PDF writes
  `<session folder>/downloads`. Popups are closed and the click that opened them says so.
- The clipboard is the browser's own, in memory: a page's `navigator.clipboard` and the agent's
  `clipboard` commands share it, and no other browser on the runner sees it. Chromium's clipboard
  permissions would reach the runner's one system clipboard, which every browser shares, so they are
  not granted.
- Recording, saved sign-ins and test accounts by name answer "… is not available in the cloud
  yet." (test accounts: "Nothing was typed."), until RUN-18.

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
- `manager.integration.test.ts` runs the manager on real Chromium against a `Bun.serve` fixture
  site (every command of the agent's browser tool, the site rules, profiles, a crash).
  `limits.integration.test.ts` does the same for the limits, the download caps, the kill switch and
  the counters, with small limits. `live-view.integration.test.ts` and
  `page-cards.integration.test.ts` (RUN-14) run frames, input, sign-in privacy, the page cards and
  the element picker. Without a Chromium for `playwright-core` 1.63.0 they are skipped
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
