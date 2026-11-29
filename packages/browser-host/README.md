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
| M2 | This package: the manager on headless Chromium, tested against a fixture site on 127.0.0.1 | this package |
| M3 | Network modes through RUN-09's gateway, the runner install (`apps/cloud-runner`), the kill switch, limits, metrics | not yet |

Until M3 the only networks are `noNetwork()` (every request refused with "The browser has no
network gateway in this workspace.") and `loopbackOnlyNetwork()` (127.0.0.1 only, for tests).

## How it works

- **One Chromium per runner** (`chromium.ts`), started on the first browser call and shared by
  every browser; closed when no page has been open for `CHROMIUM_IDLE_CLOSE_MS` (10 min).
  Chromium's own sandbox is always asked for (`chromiumSandbox: true`); nothing in the package
  can turn it off. The runner's shutdown closes it (`handleSIGTERM: false`). WebRTC is kept to the
  proxy (`--force-webrtc-ip-handling-policy=disable_non_proxied_udp`). More than 3 crashes in
  10 minutes pause browser calls for 5 minutes with a message that says so.
- **A browser per chat and browser session**, never shared between chats: each is a browser
  context of its own. A chat's `main` session keeps its member's profile (cookies and local
  storage) at `<config>/browser/profiles/<member sub>/main/storage.json`, saved every 60 s and when
  it closes; a session nobody started (a scheduled task) uses `profiles/workspace/main`. Named
  sessions (BRW-02) live in memory only, as on desktop.
- **Pages are parked** after 10 minutes without use (the context closes, the profile is saved) and
  open again where they were on the next call.
- **Every request is checked** before it leaves (`BrowserNetwork.check`): pages, frames,
  sub-resources and WebSockets through Playwright's routes, redirects in the request event (which
  Playwright's route handler never sees), and below the page through Chromium flags
  (`chromiumArgs`: the gateway's proxy in M3, name rules in loopback mode). Only `http:` and
  `https:` pages open. Service workers are off.
- **Files given to a page** (`upload`, `drop`) pass server-core's `validateFilePath` and the
  cloud's own refusals (`uploads.ts`), by the path given and by the real file a link leads to: the
  runner's files (`/proc`, `/sys`, `/run/nexgile`, the config folder outside the workspace root,
  `~/.claude`) and keys or tool credentials (`id_rsa`, `.netrc`, `.npmrc`, `.aws/`, `.kube/`,
  `.docker/`, `.p12`, `.key`…). A refusal says "Access denied" and gives the page nothing.
- **Downloads** go to the session folder's `downloads`, as on desktop. Step screenshots go to
  `<config>/browser/artifacts/<owner>/`.

## Where it differs from the desktop

The desktop's panel has a window and a person beside it; the runner has neither. So:

- `focus` answers that the cloud browser has no window; `hide` does nothing.
- Page dialogs are dismissed (a `beforeunload` is accepted) and the next result says so; popups
  are closed and the click that opened them says so.
- The clipboard is the browser's own, in memory: a page's `navigator.clipboard` and the agent's
  `clipboard` commands share it, and no other browser on the runner sees it. Chromium's clipboard
  permissions would reach the runner's one system clipboard, which every browser shares, so they are
  not granted.
- Takeover, recording, page cards (dialog, file chooser, field picker) and test accounts by name
  answer "… is not available in the cloud yet." (test accounts: "Nothing was typed.").

## Tests

```bash
cd packages/browser-host
bun test src                 # unit tests, and the integration suite when a Chromium is installed
```

- `host-parts.test.ts` and `manager.test.ts` need no Chromium.
- `manager.integration.test.ts` runs the manager on real Chromium against a `Bun.serve` fixture
  site. Without a Chromium for `playwright-core` 1.63.0 it is skipped with the reason. Chromium's
  sandbox cannot start as root: run as another user for the sandboxed run (the test then also
  checks that no Chromium process runs with `--no-sandbox`); as root the test's own launcher
  starts it unsandboxed and prints why.
