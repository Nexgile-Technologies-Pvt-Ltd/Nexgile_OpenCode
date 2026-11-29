# @nexgile/web

**Product:** Cloud (product 2) and Specs (product 3)

The browser app of the cloud and specs products: a small shell (address router, page frame, loading, error, not-found and crash
pages) that mounts the shared app, `packages/app-ui`, the same screens the desktop app shows, on a workspace runner. The shell is
WEB-01; the pages behind the reserved routes come with their own issues (the route table names each one).

It never ships with the desktop app: the desktop does not depend on or bundle this folder
(`scripts/__tests__/desktop-only-scope.test.ts`).

## Getting started

Three terminals, from the repository root, after `bun install --frozen-lockfile`. Stop `bun run cloud:dev` first if it runs (it
uses the same ports 9100 and 5180).

```bash
# 1. The headless server (packages/server) with a throwaway config folder
export NEXGILE_CONFIG_DIR="$(mktemp -d)"
export NEXGILE_SERVER_TOKEN="$(bun run packages/server/src/index.ts --generate-token)"
echo "$NEXGILE_SERVER_TOKEN"     # paste this on /__dev/runner
bun run server:dev               # ws://127.0.0.1:9100

# 2. A fake model (no key, no cost); prints its base URL, for example http://127.0.0.1:53817/v1
bun -e "const { startFakeLlmServer } = await import('./apps/electron/e2e/support/fake-llm-server.ts'); const s = await startFakeLlmServer({ reply: 'Hello from the fake model', autoModeReview: 'allow' }); console.log(s.baseUrl); await new Promise(() => {})"

# 3. The web app
bun run --cwd apps/web dev       # http://localhost:5180
```

Open `http://localhost:5180/__dev/runner`, paste the token and press Connect. The first run of the shared app shows "Choose your
provider": pick **Custom**, enter any key, the fake model's base URL, **OpenAI Compatible** and the model `fake-model`. Then
create a workspace (Select workspace > Add Workspace… > Create new) and send "hello": the reply `Hello from the fake model`
streams in. The first page load of a clean checkout takes longer while Vite pre-bundles the shared app's dependencies.

To start over, stop the server, delete the folder in `$NEXGILE_CONFIG_DIR` and close the tab (the token is kept in the tab's
session storage only).

## Commands

```bash
bun run --cwd apps/web dev                  # development server, port 5180
bun run web:build                           # production build into apps/web/dist (index.html, .vite/manifest.json, bundle-report.json)
bun run web:preview                         # serve the production build
bun run typecheck:platform                  # this app and the other platform folders
bun run lint:web
bun test apps/web                           # unit tests; the crash-screen test needs Chromium
bunx playwright install --with-deps chromium && bun run test:e2e:web:dev-runner   # end-to-end, starts both servers itself
```

| Variable | Default | What it sets |
|---|---|---|
| `NEXGILE_WEB_PORT` | `5180` | Port of the development and preview servers |
| `NEXGILE_WEB_PLATFORM_URL` | `http://127.0.0.1:4100` | Where `/api`, `/mcp` and the OAuth metadata paths go (platform-api; unused until WEB-03) |
| `NEXGILE_WEB_DEV_RUNNER_URL` | `ws://127.0.0.1:9100` | The headless server behind `/__dev/runner` (development server only) |
| `NEXGILE_WEB_PUBLIC_SENTRY_DSN` | unset | Crash reports to Sentry; unset, no report leaves the browser and `@sentry/react` is never started |
| `NEXGILE_WEB_PUBLIC_RELEASE` | `dev` | The `release` tag of crash reports |

Only variables that start with `NEXGILE_WEB_PUBLIC_` reach the bundle (`envPrefix`).

## Routes

`src/shell/routes.tsx` is the table; `src/shell/router.ts` matches the address path (the query string belongs to the shared app,
which keeps its own view in `?ws=…&route=…`). A path no route matches shows the not-found page. Each row has an `area`, the tag of
its crash reports.

| Path | Page | Built by | Area |
|---|---|---|---|
| `/` | Goes to `/__dev/runner` in a development build, `/sign-in` otherwise | WEB-01 | shell |
| `/sign-in`, `/sign-up`, `/welcome`, `/orgs/new`, `/invite` | Placeholder | WEB-03 | auth |
| `/oauth/done` | Placeholder | WEB-16 | auth |
| `/oauth/consent`, `/oauth/error` | Placeholder | HND-06 | auth |
| `/account`, `/account/:tab`, `/inbox`, `/unsubscribe` | Placeholder | WEB-15 | account |
| `/o/:orgSlug/agents`, `/o/:orgSlug/agents/new` | Placeholder | WEB-04 | agents |
| `/o/:orgSlug/agents/w/:workspaceId` | Placeholder (the shared app on the platform's runner) | WEB-05 | workspace |
| `/o/:orgSlug/agents/w/:workspaceId/creation` | Placeholder | WEB-09 | frames |
| `/o/:orgSlug/settings/:page` | Placeholder | WEB-07 | settings |
| `/o/:orgSlug/specs/*` | Placeholder | SPC-03 | shell |
| `/f/:orgId/:token` | Placeholder | SAG-05 | shell |
| `/legal/:document` | Placeholder | OPS-14 | shell |
| `/__dev/runner` | The shared app on the headless server (development build only) | WEB-01 | workspace |

`/api`, `/mcp` and `/.well-known/oauth-protected-resource…`, `/.well-known/oauth-authorization-server…` never reach the shell: the
development and preview servers send them to platform-api (`build/dev-proxy.ts`, one table that WEB-10's server uses too).

## How the shared app is mounted

`src/pages/WorkspaceAppPage.tsx`, once per page load:

1. A connector gives the runner connection (`src/host/connectors/`): `dev-runner.ts` here, the token typed on the page and the
   WebSocket `ws://<page host>/__dev/runner`, which the development server proxies to the headless server; WEB-05 adds the
   platform's gateway.
2. `createWebHost` (`src/host/create-web-host.ts`) builds the client API the desktop preload builds, `buildClientApi` over
   `CHANNEL_MAP` on a `WsRpcClient` (`mode: 'remote'`, reconnecting), plus the methods the preload answers itself, one group per
   file in `src/host/methods/`: runtime values, transport state, window and workspace, focus, system theme, the confirm dialog
   handler, three desktop features the shared app calls without catching (`desktop-only.ts`) and the placeholders that reject
   with `web.host.notYet` until WEB-02.
3. `connectRunner` waits for the handshake. A refused token or an unreachable server shows the error screen with Retry.
4. The workspace is the address's `?ws=<slug>`, else the first one; with none, the shared app shows its own workspace creation.
   `switchWorkspace` tells the runner (`window:switchWorkspace`).
5. FND-03's `mountApp` installs the `AppHost`: the API above, `createWebHostCapabilities` (every desktop flag off until WEB-02),
   the web logger and crash reporter, `filesPlatform: 'posix'`.
6. When the page goes (`pagehide`), the connection is closed. Another workspace is a full page load.

A crash while a shell page renders shows `CrashFallback` with Reload and reports it with the route's area; a crash inside the
shared app shows the shared app's own crash screen (its root boundary) and reports it through the same reporter.

## Crash reports

`src/host/crash.ts`. Nothing leaves the browser without `NEXGILE_WEB_PUBLIC_SENTRY_DSN`. With it, each event goes through the app's
filter (`crashBeforeSend`) and then `scrubWebEvent`: no user, no cookies, no credential header, every address cut to origin and
route pattern (`/o/:orgSlug/agents/w/:workspaceId`) with query values replaced and the fragment dropped, the current path's
values replaced wherever they appear, and three tags: `route`, `area`, `release`.

## Build guards

`build/guards.ts`, a Vite plugin on every build:

- fails, naming the module, when the bundle would include a file from `apps/electron/src` (the desktop's main process and
  preload code) or `apps/electron/resources` (the desktop's own resources; the theme JSON files and the artifact-kit manifest
  the shared app imports are in `packages/agent-resources` since FND-05). That the shared app has no Electron module, `ws` or
  Node built-in is FND-03's `bun run check:app-ui-browser`;
- fails when a production chunk holds the development connection's marker (`nexgile-dev-runner`), so the token form and its
  connection never ship;
- writes `dist/bundle-report.json`: the shell's initial JS and CSS (raw and gzip), the shared app's chunk group, and the locale
  chunks on their own line.

## Files restored from the removed web UI

From `b238e06a^:apps/webui/` (the old web UI, removed before the platform plan):

| File here | From | Change |
|---|---|---|
| `src/viewport.ts` | `src/viewport.ts` | None (a header line) |
| `src/__tests__/viewport.test.ts` | `src/__tests__/viewport.test.ts` | `input-viewport` imported from `packages/app-ui` |
| `src/index.css` | `src/index.css` | `@source`/`@import` paths to `packages/ui`; the shared app's own stylesheet comes with `AppRoot`, so it is not imported here |
| `src/index.html` | `src/index.html` | Absolute icon paths (nested routes); no Google Fonts (no third-party request, WEB-10 self-hosts fonts) |
| `src/public/*` | `src/public/*` | None |
| `vite.config.ts` | `vite.config.ts` | `@` is `packages/app-ui/src/renderer`; no shims (FND-03 removed the Electron modules from the shared app); no `IS_WEBUI` or login page; the edition define |

Not restored: `src/login.html` and `src/login.css` (WEB-03 builds sign-in), `src/adapter/web-api.ts` (replaced by `src/host/`),
`src/shims/*` (not needed), `src/responsive.ts` (WEB-12 if it needs it).

See [the platform restructure plan](../../docs/platform-restructure-plan.md), section 5.
