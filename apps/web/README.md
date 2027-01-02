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

# 3. The web app, and the frames origin beside it (see "Frames origin" below)
bun run --cwd apps/web dev       # http://localhost:5180, frames on http://127.0.0.1:5181
```

Open `http://localhost:5180/__dev/runner`, paste the token and press Connect. The first run of the shared app shows "Choose your
provider": pick **Custom**, enter any key, the fake model's base URL, **OpenAI Compatible** and the model `fake-model`. Then
create a workspace (Select workspace > Add Workspace… > Create new) and send "hello": the reply `Hello from the fake model`
streams in. The first page load of a clean checkout takes longer while Vite pre-bundles the shared app's dependencies.

To start over, stop the server, delete the folder in `$NEXGILE_CONFIG_DIR` and close the tab (the token is kept in the tab's
session storage only).

## Commands

```bash
bun run --cwd apps/web dev                  # development server, port 5180, and the frames server, port 5181
bun run --cwd apps/web dev:app              # the development server alone (Vite)
bun run --cwd apps/web frames               # the frames server alone
bun run web:build                           # production build into apps/web/dist (index.html, _headers.json, .vite/manifest.json,
                                            # bundle-report.json, licenses/fonts.txt), then the frames site into apps/web/dist-frames
bun run web:serve                           # the build as production serves it: dist and dist-frames with their _headers.json,
                                            # /api, /mcp and the OAuth metadata proxied to platform-api (WEB-10)
bun run cloud:dev --web=dist                # the local stack with web:build then web:serve instead of the development server
bun run cloud:dev --web=tests               # with a build for the browser tests: the development version in a few files, in
                                            # apps/web/dist-tests (web:build:tests, e2e/README.md)
bun run web:preview                         # Vite's preview server (the headers of _headers.json too)
bun run typecheck:platform                  # this app and the other platform folders
bun run lint:web
bun test apps/web                           # unit tests; the crash-screen test needs Chromium
bunx playwright install --with-deps chromium firefox webkit   # once, for the end-to-end suites
bun run test:e2e:web:dev-runner                              # end-to-end on the development runner, starts both servers itself
bun run test:e2e:web                                         # end-to-end against the local stack (WEB-11, e2e/README.md)
bun run test:e2e:web:dev-runner -- --grep host-methods   # WEB-02's host methods (after the smoke test, which they depend on)
bun run test:e2e:web:dev-runner -- --grep frames.e2e     # WEB-13's frames origin
bun run web:build && bun run perf:bundle:web               # the build against apps/web/quality/budgets.json (WEB-12)
bun run test:e2e:web -- accessibility.e2e.ts                # every screen under axe, desktop browsers and the two phones
bun run test:e2e:web -- --project=mobile-webkit             # the phone projects run accessibility, touch and cowork-phone.e2e.ts
```

The development-runner suite (`e2e/dev-runner/`) runs in Chromium, then Firefox, then WebKit on the
same two servers. In each browser it runs `smoke.e2e.ts` first (the first browser's onboards the
fresh server; its project is a dependency of the others, so it runs with any `--grep`), then the
other files in its workspace (`host-methods.e2e.ts`, `frames.e2e.ts`). `e2e/README.md` describes
both suites, their fixtures and the flake policy. Each file starts the fake model on port 4196 (`NEXGILE_E2E_FAKE_LLM_PORT`),
the address the first file's connection keeps. The config stages one copy of the artifact kit for both servers
(`NEXGILE_ARTIFACT_KIT_DIR`, `frames/kit-stage.ts`), so the headless server builds app creations and the frames server serves the
same files.

| Variable | Default | What it sets |
|---|---|---|
| `NEXGILE_WEB_PORT` | `5180` | Port of the development and preview servers, and of `web:serve` |
| `NEXGILE_WEB_HOST` | unset (Vite's `localhost`) | Address the development and preview servers listen on; `bun run cloud:dev` sets `127.0.0.1`, the address of its health check, since `localhost` can be ::1 only (GitHub's Linux runners). `web:serve` always listens on `127.0.0.1` |
| `NEXGILE_WEB_PLATFORM_URL` | `http://127.0.0.1:4100` | Where `/api`, `/mcp` and the OAuth metadata paths go (platform-api), from every server above |
| `NEXGILE_WEB_DEV_RUNNER_URL` | `ws://127.0.0.1:9100` | The headless server behind `/__dev/runner` (development server only) |
| `NEXGILE_WEB_PUBLIC_SENTRY_DSN` | unset | Crash reports to Sentry; unset, no report leaves the browser and `@sentry/react` is never started |
| `NEXGILE_WEB_PUBLIC_RELEASE` | `dev` | The `release` tag of crash reports |
| `NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN` | `http://127.0.0.1:5181` | The frames origin (no path), e.g. `https://frames.<separate domain>`; `dev` sets it from `NEXGILE_FRAMES_PORT`. An `https:` one makes a production build: HSTS and `upgrade-insecure-requests` (WEB-10) |
| `NEXGILE_WEB_PUBLIC_OBJECT_STORAGE_ORIGIN` | unset | Object storage's public origin (PLT-17's `OBJECT_STORAGE_PUBLIC_ENDPOINT`): added to the policy's `img-src` and `connect-src` for signed uploads and previews (WEB-14) |
| `NEXGILE_WEB_PUBLIC_PREVIEWS_ADDRESS` | unset | The address of the previews, the same as platform-api's `PLATFORM_PREVIEWS_ADDRESS`, such as `https://previews.example.net`: the names below it go into the policy's `frame-src`, so that the [editor in the browser](../../docs/cloud/web-editor.md) (SHW-6) opens inside the app, and may copy, paste and fill the screen. Without it the editor opens in a tab of its own |
| `NEXGILE_WEB_PUBLIC_ACCOUNT_SIGNUP_URL` | unset | The Nexgile account's registration page; `/sign-up` links to it when set (decision D4) |
| `NEXGILE_WEB_PUBLIC_ACCOUNT_URL` | unset | The Nexgile account's profile page; `/account` links to it when set (decision D4) |
| `NEXGILE_WEB_PUBLIC_STATUS_URL` | unset | The status page: the Help menu's "Service status" (OPS-04); unset, no item |
| `NEXGILE_WEB_PUBLIC_SUPPORT_EMAIL` | unset | The support mailbox, one plain address: the Help menu's "Report a problem" drafts an email to it with the page's organisation and workspace ids, the last request id, the browser and the release (OPS-09, `src/shell/report-problem.ts`); unset or not one address, no item. `support@nexgile.com` in `infra/deploy/web-env/` |
| `NEXGILE_WEB_PUBLIC_FEEDBACK_URL` | unset | The beta feedback address: the Help menu's "Send feedback" while the beta allow-list is on (OPS-10) |
| `NEXGILE_FRAMES_APP_ORIGINS` | `http://localhost:5180,http://127.0.0.1:5180` | App origins that may embed frames and send them documents (frames dev server and build); required for an `https:` frames origin |
| `NEXGILE_FRAMES_PORT` | `5181` | Port of the frames dev server that `dev` starts, and of the frames site `web:serve` serves (`bun run cloud:dev` sets it from `NEXGILE_DEV_FRAMES_PORT`) |
| `NEXGILE_ARTIFACT_KIT_DIR` | unset | A staged kit the frames server serves as it is; unset, `dev` stages one in a temporary folder |

Only variables that start with `NEXGILE_WEB_PUBLIC_` reach the bundle (`envPrefix`).

## Routes

`src/shell/routes.tsx` is the table; `src/shell/router.ts` matches the address path (the query string belongs to the shared app,
which keeps its own view in `?ws=…&route=…`). A path no route matches shows the not-found page. Each row has an `area`, the tag of
its crash reports.

| Path | Page | Built by | Area |
|---|---|---|---|
| `/` | Signed out: `/sign-in`; no organisation: `/welcome`; else the first page of the current (or first) organisation, `/o/:orgSlug/home` | WEB-03, ACC-1 | shell |
| `/sign-in`, `/sign-up` | Sign-in and first sign-up (`SignInPage.tsx`, `SignUpPage.tsx`) | WEB-03 | auth |
| `/welcome`, `/orgs/new` | No organisation yet; create one (`WelcomePage.tsx`, `CreateOrgPage.tsx`) | WEB-03 | auth |
| `/invite` | An invitation link, `#token=…` (`InvitePage.tsx`) | WEB-03 | auth |
| `/account`, `/account/:tab` | The account area (`account/AccountLayout.tsx`): Profile and sessions (WEB-03's `AccountPage.tsx`, also `/account/profile`), Notifications, API tokens, Data and privacy (`account/PrivacyTab.tsx`); an unknown tab is the not-found page | WEB-03, WEB-15, OPS-07 | account |
| `/inbox` | The person's notifications (`notifications/InboxPage.tsx`) | WEB-15 | account |
| `/unsubscribe` | An email's unsubscribe link, `#t=…`, public (`notifications/UnsubscribePage.tsx`) | WEB-15 | account |
| `/oauth/done` | Placeholder | WEB-16 | auth |
| `/oauth/consent`, `/oauth/error` | Placeholder | HND-06 | auth |
| `/o/:orgSlug/home` | What waits for the person, the box to start something, what goes on (`home/HomePage.tsx`, [home.md](../../docs/cloud/home.md)) | Home | home |
| `/o/:orgSlug/agents` | Agents home (`cloud/agents/AgentsHomePage.tsx`) | WEB-04 | agents |
| `/o/:orgSlug/agents/open` | Cowork (`cloud/agents/CoworkPage.tsx`). Direct chat uses the shared composer without starting a runner. See [Home and Cowork](../../docs/cloud/home.md#cowork-begins-with-a-chat). | Home | agents |
| `/o/:orgSlug/agents/new` | New workspace (`cloud/agents/NewWorkspacePage.tsx`; flag `cloud.workspace.create`) | WEB-04 | agents |
| `/o/:orgSlug/agents/w/:workspaceId` | The shared app on the workspace's runner, through the platform's gateway (`cloud/agents/WorkspacePage.tsx`) | WEB-05 | workspace |
| `/o/:orgSlug/agents/w/:workspaceId/creation` | A creation in a tab of its own (Open in browser): the workspace page with only the creation's view (`WorkspaceCreationPage`) | WEB-05, WEB-09 | frames |
| `/o/:orgSlug/settings/:page` | Organisation settings (`settings/OrgSettingsPage.tsx`): the pages registered in `settings/pages/index.ts` (see "Organisation settings" below); a page another issue builds shows the placeholder naming that issue | WEB-07 | settings |
| `/o/:orgSlug/specs/*` | The Specs area (`specs/routes.tsx`, flag `specs.enabled`): the projects, a project's home and settings, a spec, a work item's placeholder (SPC-10); see "Specs area" below | SPC-16 | specs |
| `/f/:orgId/:token` | Placeholder | SAG-05 | shell |
| `/legal/:document` | The legal pages, without signing in (`legal/LegalPage.tsx`): `terms`, `acceptable-use`, `privacy`, `subprocessors`, `cookies`, `dpa`, `notices`; their texts are `src/legal/*.md` (see "Legal pages" below); another document is the not-found page | OPS-14 | shell |
| `/__dev/runner` | The shared app on the headless server (development build only) | WEB-01 | workspace |

`/api`, `/mcp` and `/.well-known/oauth-protected-resource…`, `/.well-known/oauth-authorization-server…` never reach the shell: the
development and preview servers send them to platform-api (`build/dev-proxy.ts`, one table that WEB-10's server uses too).

## Legal pages

OPS-14 (#475). The texts are Markdown files in `src/legal/` (`terms.md`, `acceptable-use.md`, `privacy.md`,
`subprocessors.md`, `cookies.md`, `dpa.md`, `notices.md`), each with front matter `title`, `version` (the date it takes
effect), `requiresReacceptance` and `draft` ("Draft, not yet reviewed" until counsel signs it off). `build/legal-documents.ts`
reads and checks them when the build starts (`src/legal/documents.ts`) and hands them to `LegalPage.tsx` as the virtual
module `virtual:nexgile-legal-documents`, with the texts of LICENSE, NOTICE and TRADEMARK.md for `/legal/notices`. The
build fails on a missing text, a version or `requiresReacceptance` that differs from `LEGAL_VERSIONS`
(`packages/platform-client/src/legal.ts`), Markdown the pages cannot show (`src/legal/markdown.ts`: headings `##` to
`####`, paragraphs, lists, tables, bold, code, links to `/…`, `#…`, `https:` and `mailto:`), a `[TBD: …]` in a text that
is not a draft, or a subprocessor table that differs from `docs/privacy/subprocessors.md` (`bun apps/web/scripts/publish-subprocessors.ts`
rewrites it). The pages are drawn as React elements: no HTML is set (Trusted Types, WEB-10).

- Links: `legal/LegalLinks.tsx` at the bottom of `/sign-in`, `/sign-up`, the acceptance screen and each legal page; the
  Help menu's "Terms and privacy" (`shell/help-links.ts`); the shared app's "Open source notices" opens `/legal/notices`
  (`host/methods/open-url.ts`).
- Acceptance: until the person has accepted the current terms, acceptable use policy and privacy notice, the platform
  answers 403 `legal_not_accepted` and the session is `legal`; `legal/AcceptScreen.tsx` calls `legal.required` (the list
  and the CSRF token) and `legal.accept`, then reads the session again. A change that needs no new acceptance shows
  `legal/UpdatedBanner.tsx` under the header for 30 days, until it is closed (`nexgile.web.legalUpdated.v1`).
- How to publish a new version: `docs/legal/publishing.md`.

## Session, sign-in guard and organisations

WEB-03 gives every later page these (keep the names; the person-facing guide is `docs/cloud/signing-in.md`):

- **`src/shell/platform.ts`**: `platform`, the tab's one `createPlatformClient` (cookie mode, `X-Nexgile-Client: web`).
  Pages call `platform.call(id, input)` with PLT routes; no file of `src/` calls `fetch` itself
  (`shell/__tests__/platform-calls.test.ts` checks). The CSRF token from `GET /api/v1/me` lives in the client's memory
  and goes out as `X-CSRF-Token` on unsafe methods. A 401 goes to the session; a 401 `reauth_required` is read from its
  body: `ReauthNotice` shows `web.signIn.reauthRequired`, then the tab goes to its `details.signInUrl` (only
  `/api/v1/auth/sign-in?…` of this origin is followed).
- **`src/shell/session.ts`**: `sessionStore` and `useSession()` (`loading`, `signed-out`, `signed-in`, `legal`, `error`; the
  first page that asks loads `me.get` once; `legal` is OPS-14's 403 `legal_not_accepted`, on `me.get` or any other call:
  `SignedInRoute`, `/` and `/invite` then show the acceptance screen, `legal/AcceptScreen.tsx`), `useKnownSession()` (reads without asking: the header), `requireSignedIn(path)`,
  `orgBySlug(slug)`, `homePathFor(session)`. The session is read again on `visibilitychange` when the last answer is
  older than 5 minutes and after every organisation change. A 401 signs the tab out and posts `{ type: 'signed-out' }`
  on `BroadcastChannel('nexgile-session')`; the other tabs sign out too. A failed `me.get` while signed in keeps the
  session (logged); at load it shows `ErrorScreen` with Retry, never the sign-in page. `sessionStore.signOut()` calls
  `auth.signOut`, clears the tab even when that fails, and goes to `endSessionUrl` or `/sign-in`.
- **`src/shell/return-to.ts`**: `safeReturnTo` (the same rule and test cases as platform-api's), `currentReturnTo()`
  (path and query, never the fragment), `signInPathFor(path)`.
- **`SignedInRoute`** wraps every row with `signIn: true`; **`OrgRoute`** also wraps every `/o/:orgSlug/…` row
  (`ShellApp.tsx`'s `guardPage`): a slug that is not one of the person's memberships shows the not-found page, and a
  slug that is not the current organisation is made current (`me.currentOrg.set`) before the page shows. Pages below it
  read `useCurrentOrg()` (`{ orgId, slug, name, role }`).
- **`OrgSwitcher`** in `ShellFrame`'s header (Radix menu through `@nexgile/ui/ui/styled-dropdown`), shown once the tab
  knows who is signed in; it never asks for the session itself, so the not-found page and the development runner send
  no request.
- **Invitations**: `src/shell/invite-token.ts` reads `#token=…` and removes it from the address bar at once. Signed out,
  the token waits in `sessionStorage` (`nexgile.web.pendingInvitation`, at most an hour) through the sign-in, which
  returns to `/invite` (the token never goes into `returnTo`). A guest's invitation does the same with a key of its own
  (`nexgile.web.pendingGuestInvitation`) and its own page. Those are the only tokens the web app writes to browser
  storage.
- Names (organisations, inviters, people) are React text, cut to 80 characters with the whole value in `title`
  (`src/shell/display.ts`).

In a development build without platform-api (the development runner set-up above), `/` and every signed-in page show
"Could not connect" with a link to `/__dev/runner`.

## Agents

WEB-04's pages and their parts live in `src/cloud/agents/` (the person-facing guide is
`docs/cloud/connect-a-repository.md`). Rules are in plain modules with unit tests; the pages only render them.

- **`workspaces-store.ts`**: one `WorkspacesStore` per organisation (`workspacesStoreFor(orgId)`, `useWorkspaces`) reads
  every page of `workspaces.list` (`kind: 'interactive'`), every 2 s while a row is in a passing state
  (`isPassingState`), else every 30 s, never while the tab is hidden, one request at a time for all readers; after 3
  failed reads in a row it shows `cloud.agents.retrying` and waits 30 s. `upsert`/`remove` apply an action's answer at once.
- **`agents-model.ts`**: `workspaceActions` (Open, Start, Stop, Delete by `myAccess` and state), `canCreateWorkspace`,
  `canInstallApp`, `groupWorkspaces` (Yours, Shared with you, Other), the path helpers.
- **`agents-errors.ts`**: `agentsProblem(error, { onWorkspace })`, the words for any refused call: 404 on a workspace is
  `cloud.workspace.gone` (the row goes), `feature_disabled` is `web.flags.disabled`, `workspace_suspended`, 402 quota with
  the limit and the usage link, 503 `capacity_full` is `cloud.capacity.full` (OPS-13), `confirm_mismatch`, 429, 403,
  offline; anything else names the `requestId`. A 401 is left to the session. The workspace page shows a start refused
  at capacity in the start-up view's alert (the start it asked for on opening) or, once the shared app ran, on the
  connection watch's `capacity` screen with Retry.
- **`state-labels.ts`**: the key of every PLT-07 state and stop reason and of every RUN-03 repository state and error.
- **`new-workspace.ts`**: the form's rules (`checkWorkspaceName`, `RepositorySelection` of 1 to 5, the time-zone
  preset), `NewWorkspaceForm.submit` (one request per click, one idempotency key until it succeeds; `createProblem`
  puts a refusal on its field) and `RepositoryBrowser` (search after 300 ms, pages of 100, a late answer dropped; an
  empty list of an installation made in the last 2 minutes is read again every 2 s while PLT-05's first sync runs).
- **`startup-phases.ts`** and **`WorkspaceStartup.tsx`**: the start-up view (platform phase from `workspaces.get`, then
  the runner's `cloud-workspace:get-status` and its push, then RUN-05's trust card, which sends the `headSha` of the
  summary it showed). WEB-05 mounts it on the workspace page with its runner connection; a start-up still not running
  after 5 minutes adds one `workspace_startup_slow` breadcrumb.
- **`workspace-menu.ts`**: `createWorkspaceMenu` gives the shared app's workspace switcher the organisation's
  workspaces (`AppHost.workspaceMenu`, app-ui `host/types.ts`): with it, `WorkspaceSwitcher` and
  `CompactWorkspaceSwitcher` list Yours and Shared, All workspaces and New workspace, and each item is a page load;
  without it (the desktop app) they keep the local workspaces.
- **`DeleteWorkspaceDialog.tsx`**, **`InstallButton.tsx`**, **`CopyLinkButton.tsx`**, **`GitInstallReturnPage.tsx`**.

Tests: `src/cloud/agents/__tests__/` (unit, and `platform-calls.test.ts` with PLT-13's route schemas over a mocked
`fetch`), `e2e/workspaces.e2e.ts` and `e2e/connect-repository.e2e.ts` on the local stack with the fake GitHub's install
page and fault switch (`docs/cloud/local-stack.md`, "Fake GitHub"). A workspace made there reaches Running only in
runner containers (`bun run runner:image`, then `NEXGILE_DEV_RUNNERS=provider` for `cloud:dev` and the suite); the
tests that wait for Running skip in the default host mode (`e2e/support/runners.ts`). The start-up journeys on the
workspace page run there too (see "Workspace page" below).

## Workspace page

`/o/:orgSlug/agents/w/:workspaceId` (WEB-05, `src/cloud/agents/WorkspacePage.tsx`) is the shared app on a cloud
workspace's runner, through the platform's gateway. The person-facing guide is `docs/cloud/working-in-a-workspace.md`.

- **Connector** (`src/host/connectors/platform.ts`, `connectToCloudWorkspace`, statuses `CloudConnectStatus`):
  `workspaces.get`; not found (404, 403 `forbidden`, deleting, or `myAccess: 'manage'`) opens no WebSocket; a stopped
  workspace gets one `workspaces.start`; it waits for `running` (WEB-04's start-up view shows the phases), then gives
  the gateway's URL for this origin with no token: PLT-08 authenticates the cookie session on the upgrade.
- **Client** (`cloud-client.ts`, `CloudRpcClient`): `WsRpcClient` with its reconnect and replay, waiting for `online`
  while the browser is offline, and held while the page asks the platform what a close means or shows a screen that
  needs the person.
- **Closes** (`close-codes.ts`, `CLOSE_HANDLING`, one row per PLT-08 close key, checked by the type and
  `close-codes.test.ts`) and **`ConnectionWatch`** (`connection-watch.ts`, the screens drawn over the app: waking,
  limited, error, protocol error, failed, not found, gone, sign-in). A 1006 before the socket opened is a refused
  upgrade, so the watch asks the platform why (`me.get`, `workspaces.get`). `session_ended` with `role_changed` or
  `access_removed` is about the workspace, not the sign-in: the watch reads `workspaces.get` again. Every reconnect reads
  the workspace again, so a changed role applies.
- **First screen** (`first-screen.ts`): the project of the workspace's first repository (its checkout's folder from
  RUN-03's `cloud-workspace:get-status`), unless the address has `?route=` or `?panels=`; notification links (WEB-15)
  use `?route=projects/project/<slug>`. The page waits for every repository to be ready and trusted, or for Open the
  workspace.
- **Role** (`shared-app-host.ts`): `myAccess` reaches the shared app as `AppHost.workspaceAccess`, read with app-ui's
  `useWorkspaceAccess()` (`'owner'` on the desktop). A viewer gets the "View only" banner (`role="status"`) above the
  app. A call the runner refuses with `FORBIDDEN_ROLE` shows one `cloud.workspace.viewOnlyRefused` toast from the web
  host (`create-web-host.ts`); app-ui's `isForbiddenRole` keeps composers from adding an error of their own. A role
  that changes once the shared app has run loads the page again at the same address.
- **Desktop-only actions** in threads (Copy wake link, Open trace) are hidden where the host lacks
  `threads.getWakeLink` or `threads.openTrace` (app-ui `useThreadDesktopActions`).
- **AI connections** (WEB-06, person-facing guide `docs/cloud/ai-connections.md`): the host capability `providerHost` is
  `'cloud'` here (`host-capabilities.ts`; the desktop's is `'desktop'`), read with app-ui's `useProviderHost()`. The
  provider screens pass it to RUN-11's `providerAvailability` and `checkCloudEndpointUrl` (`packages/shared/src/config/`)
  and keep no copy of their rules: what a hosted runner cannot use is listed under "Only in the desktop app" with its
  reason, a base URL it cannot reach keeps Finish disabled, and the form checks RUN-11's limits before sending
  (app-ui `components/apisetup/cloud-setup.ts`). RUN-11's policy channel (`cloud-workspace:get-provider-policy`) is read
  each time a provider screen mounts. Only the owner manages connections (`pages/settings/ai-settings-roles.ts`, RUN-10's
  lowest roles); a `FORBIDDEN_ROLE` refusal on an AI connection or sign-in channel says `cloud.ai.ownerManages` instead of
  the view-only words. The runner's English refusals are worded by key (`src/host/ai-error-keys.ts`: its limit messages
  by exact text, its reason keys, the egress gateway's refusal); any other text, such as the provider's own error, is
  shown as it came. In development builds `NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS` (`bun run cloud:dev` sets the fake
  model's `127.0.0.1:4120,host.docker.internal:4120`) lists the exact `host:port` addresses the form accepts although
  they are local, matching the runner's `NEXGILE_DEV_ENDPOINT_HOSTS` (`src/host/dev-endpoint-hosts.ts`, `AppHost.devEndpointHosts`).
  The subscription sign-ins (`src/host/sign-ins.ts`) are listed only while the policy's `enabledSignIns` names them
  (RUN-11's `CLOUD_SIGNIN_POLICY` has none yet): Claude's popup is opened within the click before `startClaudeOAuth`
  answers, and its code is pasted as on the desktop; ChatGPT's popup goes to `chatgpt:startOAuth`'s address and the
  person pastes the address its last page ended on (`http://localhost:1455/auth/callback?…`), sent unchanged with
  `completeChatGptOAuthFromUrl(flowId, address)`; Copilot's device code shows with Copy code and a link to GitHub's
  page, and the tab asks `copilot:getAuthStatus` every 3 s (15 minutes at most) because the request can time out
  first. A blocked popup becomes a notice whose button opens the page, and `NOT_OFFERED_IN_CLOUD` (the `cloud.signin`
  kill switch) reads `web.flags.disabled`.

Tests: unit tests in `src/host/connectors/__tests__/` (close codes, the watch with a fake client, platform and clock,
the connector) and `src/host/__tests__/` (the `FORBIDDEN_ROLE` toast, `workspaceAccess`); e2e on the local stack with
runner containers (`NEXGILE_DEV_RUNNERS=provider`), each workspace made once per file with `createReadyWorkspace`
(`e2e/support/workspace.ts`):

- `golden-journey.e2e.ts`: create, trust, ask the project chat, the thread's commit and pull request on the fake GitHub,
  resolve; its `@nightly` variants (`golden-journey.nightly.e2e.ts`) run the same journey with a real model key on the
  fake GitHub in App mode, then a pull request merged while the workspace is stopped, which the wake shows merged
  before the project is opened;
- `reconnect.e2e.ts`: every close code, a refused upgrade, sign-out elsewhere, offline, the kill switches, a drop while
  a reply streams, `workspaces.stop` while a thread works, two and ten tabs, a viewer, HTML in names;
- `tasks.e2e.ts` (step 9): Stop mid-stream, a Manual permission prompt, a plan, switching model, a thread started, told
  something while it works and asked a question, Review changes with a line comment, Apply to my folder, resolve and
  reopen, a commit pushed from Source Control, a Tasks board task run to Done, a schedule's Run now, a reload mid-turn,
  two tabs and a viewer. The model is `startScriptedModel` (`e2e/support/fixtures.ts`), whose answers each test sets;
  `e2e/support/scripted.ts` tells the coordinator, threads, chats and Auto mode's reviewer apart.

## Account area and notifications

WEB-15 builds the person's own settings and the notification parts of the shell; later issues add theirs (keep the
names). The person-facing guide is `docs/cloud/notifications-and-tokens.md`.

- **Account area** (`src/account/AccountLayout.tsx`): `ACCOUNT_TABS` is the one list of tabs, each
  `{ id, labelKey, load, available? }` (`id` is the `/account/<id>` segment, `load` a dynamic import, `available` hides
  it): `profile`, `notifications`, `api-tokens` (shown only while platform-client's `ROUTES` has PLT-14's
  `me.apiTokens.list`), `privacy` (OPS-07). HND-06 adds `connected-apps`. From 768 px the tabs are an ARIA `tablist`
  (arrow keys, Home, End; the tab the keyboard chose keeps the focus); below, a select.
- **Data and privacy** (OPS-07, `src/account/PrivacyTab.tsx`, `src/privacy/`): "Download my data" and the organisation's
  Data page share `ExportsStore` (`exports.ts`: one create per press with an `Idempotency-Key`, the list read again while
  an export is being made, 2 s growing to 10 s, never the one export, whose read issues an audited link; Download reads
  it for a fresh link) and `ExportsSection.tsx`. The error-report switch writes WEB-02's per-browser answer and tells
  the reporter (`consentChanged`). "Delete account" is `ConfirmByTyping` with the account's email; 202 ends the session
  in every tab without a sign-out call (`sessionStore.ended`) and `/sign-in?accountDeleted=<hardDeleteAfter>` says so
  once (`account-deleted.ts`); `privacy-errors.ts` words `sole_owner`, `reauth_required`, `gone` and the daily limits.
  A deleted organisation's email links to `/o/<slug>/settings/data#restore=<orgId>`: `OrgRoute` shows
  `RestoreOrgPage.tsx` there instead of the not-found page, and the id moves into the query so a sign-in keeps it
  (`restore-target.ts`). `web.privacy.deletedUser` names the author of what a deleted account wrote (SPC-05, SPC-11).
- **Notification preferences** (`src/account/preferences.ts`, `NotificationPreferencesTab.tsx`): `switchValue` reads a
  switch as PLT-12 does (the organisation's own row, else the person's row for every organisation, else the catalogue's
  default; a mandatory email is on and locked). `PreferencesStore` saves each change at once and alone (PLT-12's `PUT`
  upserts the rows it is given), one at a time, and puts a failed change back with a toast; "Reset to my default" is
  PLT-12's `DELETE …/notification-preferences?orgId=`. The types, categories and defaults come only from
  platform-client's `NOTIFICATION_TYPES_PUBLIC` (`src/notifications/catalogue.ts`).
- **API tokens** (`src/account/tokens/`): `CreateTokenDialog.tsx` (name, expiry, scopes grouped by area with the ones
  the role does not allow disabled; WEB-18's service tokens reuse it with their own `create` and `title`),
  `TokenRevealDialog.tsx` (the token shown once, Copy, "Did you copy the token?"; the token lives only in that dialog's
  props), `token-form.ts` (validation and `tokenProblem(error)`, which words PLT-14's refusals by code).
  `__fixtures__/fake-api-tokens.ts` answers PLT-14's three routes for the unit tests.
- **Inbox store** (`src/notifications/inbox-store.ts`): one store per scope (`{ orgId, unreadOnly }`, from
  `inboxStore()` in `runtime.ts`), shared by the bell and `/inbox`: pages of 25 with the cursor, the unread count,
  optimistic read and archive with rollback, items from the stream added once (by id), and `resync` reading again.
- **Stream leader** (`src/notifications/stream.ts`): one `GET /api/v1/me/notifications/stream` per browser. The tabs
  elect a leader with `navigator.locks` (`nexgile-notifications`); the leader forwards each event to the other tabs on
  `BroadcastChannel('nexgile-notifications')`, and reads and archives go the same way. When the leader's tab closes the
  next tab opens the stream with `Last-Event-ID`. A failed open waits PLT-12's `retry:` (5 s, then longer; 60 s after a
  429); after three failures in a row every visible tab polls the count each minute until the stream opens again.
  `sse.ts` parses the event stream (`platform-client`'s `events()` opens it with the session's cookies).
- **Alerts** (`src/notifications/alerts.ts`): only the leader alerts, only for an item no tab saw before: a toast in a
  visible tab (the shell's `ShellToaster`, or the shared app's own on the workspace page), a browser notification in a
  hidden one when WEB-02's switch is on and the browser granted permission (never for PLT-12's batched types).
- **Link registry** (`src/notifications/links.ts`): `registerNotificationLink(typePrefix, link)` maps a type
  (`quota.warning`) or a family (`thread.`) to the page it opens; `itemLink(item)` gives `null` when no link is
  registered or the page is not built yet (`pageExists`: not a placeholder, and a settings page only once it is
  registered), so the item shows without a link. Payload values are URL-encoded into the path. SPC-16 registers the
  `specs.` links; other areas add theirs the same way.
- **Shell parts** (`src/notifications/shell-parts.tsx`): the bell, the runtime (stream and alerts) and the toaster load
  only once someone is signed in, so the shell's first load carries none of them. The workspace page gets the same bell
  in the shared app's top bar through the host's `topBarEnd`.
- **Tests**: `src/notifications/__tests__/`, `src/account/__tests__/`, `src/privacy/__tests__/`, and `e2e/inbox.e2e.ts`,
  `notification-preferences.e2e.ts`, `unsubscribe.e2e.ts`, `api-tokens.e2e.ts`, `privacy.e2e.ts` (notifications come from
  `apps/platform-api/scripts/dev-notify.ts`, through `e2e/support/notifications.ts`).

## Organisation settings

WEB-07 builds the settings frame and its first pages; other issues add theirs (keep the names). The person-facing guide is
`docs/cloud/organisation-settings.md`.

- **Registry** (`src/settings/registry.ts`): `registerOrgSettingsPage(def: OrgSettingsPageDef)` and `allowedPages(role)`.
  A page is `{ id, titleKey, order?, action?, minRole?, load }`: `id` is the `:page` segment, `load` a dynamic import of
  a module whose default export takes no props. The navigation shows the pages the role may see, by `order` (General 10,
  Data and privacy 15, Members 20, Workspaces 30, Git 40, Secrets 45, AI 50, Network access 60, API tokens 70, Usage 80,
  Billing 90, Audit log 100, Activity 110, SPC pages from 200; `KNOWN_PAGE_ORDER` has these). A page that declares an
  `action` is shown when PLT-04's `ROLE_ACTIONS` gives the role that action; only a page without one compares the role
  with `minRole`. The web app keeps no copy of PLT-04's matrix, and the server still answers 403 to anything the role
  may not do. Registering one id twice throws.
- **One line per page** in `src/settings/pages/index.ts`: WEB-16 `network`, WEB-17 `ai`, WEB-18 `api-tokens`, `usage`,
  `billing`, `audit` and `activity`, OPS-07 `data` (`src/privacy/OrgDataPage.tsx`, owners and admins), PLT-18 `sso`,
  SPC pages.
  Until its issue registers it, a page of `PENDING_PAGES` shows WEB-01's placeholder naming that issue, so a link to it
  (a quota message links to `usage`) never shows the not-found page.
- **Parts for pages** (`src/settings/components/`): `SettingsTable` (caption and headers, cursor paging with Load more,
  loading, empty and error states with Retry, rows the arrow keys move through, an optional filter), `SettingsDialog`
  (a native `<dialog>` with `showModal()`, rendered at the end of `<body>` so one dialog can open another),
  `ConfirmByTyping` (enabled only when the typed text matches), `ConfirmDialog`, `ProblemNotice`, `usePagedList`,
  `usePeriodicRefresh` and `useCountdown` (a 429's wait). `settingsProblem(error)` (`src/settings/settings-errors.ts`)
  words any refused call by its code and `details`, never by the English message, and names the `requestId` of anything
  unexpected.
- **Secrets** (`src/settings/pages/SecretsPage.tsx`, `SecretDialog.tsx`, `secret-rules.ts`, `secret-form.ts`): any page
  that stores a secret through PLT-09 uses `SecretsPage` or `SecretDialog` with a `scope` of `{ kind: 'org' }` or
  `{ kind: 'workspace', workspaceId }`, and the checks of `secret-rules.ts` (name rule, reserved names, 64 KiB in UTF-8
  bytes, expiry, the provider-variable warning from `@nexgile/shared/agent/connection-env-keys`). A value lives only in
  the dialog's state and goes only into the `PUT` body.
- **Crash reports**: `reportSettingsProblem(error, pageId)` (`src/settings/settings-crash.ts`) reports an unexpected
  failure with the tags `area: 'settings'` and `page`, and a message of codes and the request id only. Development and
  test builds also keep the reports in `window.__nexgileSettingsReports` for end-to-end tests.
- **Tests**: `src/settings/__tests__/` (unit, and `platform-calls.test.ts` on the real platform client against a
  recorded `fetch`), and `e2e/org-settings.e2e.ts`, `members.e2e.ts`, `workspace-access.e2e.ts`, `git-settings.e2e.ts`,
  `secrets.e2e.ts`, `machines.e2e.ts` (machines that the organisation connects: the real program on this computer).

## Specs area

SPC-16 builds the Specs product's pages; the person-facing guide is `docs/specs/getting-started.md`, the roles are
`docs/specs/roles.md`. WEB-01's row `/o/:orgSlug/specs/*` renders `SpecsArea` (`src/specs/routes.tsx`, one lazily loaded
chunk), which reads the rest of the address with `matchSpecsRoute` (`src/specs/paths.ts`, which also builds every
address):

| Path under `/o/:orgSlug/specs` | Page | Who sees what |
|---|---|---|
| (none) | `SpecsHomePage.tsx`: the projects `GET …/spec-projects` returns for the person, newest activity first, read again on window focus and every 30 s | New project for organisation owners, admins and editors |
| `/new` | `NewProjectPage.tsx`: name, key (suggested from the name, checked as typed), description, visibility | the view-only role is told to ask an admin |
| `/:KEY` | `ProjectHomePage.tsx`: the specs with type and phase filters (`data-ready` once every page is in, 500 at most), recent activity; read again on SPC-02's project events and on focus | New spec with `spec.create` |
| `/:KEY/settings/:tab` | `ProjectSettingsPage.tsx`: `general` (`project.manage`), `members` (everyone; controls with `members.manage`), `repositories` (`repositories.manage`); `/settings` opens the first one the person may see | a tab the person may not see is the not-found page |
| `/:KEY/s/:specSlug[/:kind]` | `SpecPage.tsx`: the spec's documents read-only until SPC-03's editor; `?thread=` keeps a comment link's thread for SPC-05 | |
| `/:KEY/history` | `versions/ProjectHistoryPage.tsx` (SPC-06): the project's versions by day, filtered by spec, document (`?documentId=`), person, kind and dates; Open shows a version on its document | the server lists only documents the person can read |
| `/:KEY/items/:itemKey` | WEB-01's placeholder naming SPC-10, once the project resolves | |
| `/:KEY/tests` | `tests/TestCasesPage.tsx` (TST-1.2): the project's test cases with search, filters and grouping in the address, folding groups, bulk changes and the create dialog (`NewTestCaseDialog.tsx`); the tab shows while `specs.tests` is on | ticks and changes with `tests.write`, Delete with `tests.manage` |
| `/:KEY/tests/cases/:n` | `tests/TestCasePage.tsx`: `TC-<n>` with its fields, steps, work items, criteria (picked with their text), files, discussion and history; saves carry the version (409: Reload and apply my change again) | read-only without `tests.write`; comments with `tests.comment` |

- **Roles:** the pages never decide access. They show what the project's `allowed` (SPC-01's answer for the person)
  and PLT-04's `ROLE_ACTIONS` allow (`src/specs/permissions.ts`), and the server decides every request; a refusal reads
  the project again, so the page follows the person's current rights. A key or slug that does not resolve, another
  organisation's included, is the not-found page.
- **Calls:** only through `platform.call` (`@nexgile/platform-client`); creates send one `Idempotency-Key` per
  submission and the same key again on Retry (`src/specs/submission.ts`), so a double click or a dropped answer makes
  one project or spec. Errors are worded by code (`src/specs/specs-errors.ts`), never by the server's English message.
- **Strings:** `specs.project.*` and `specs.members.*` in `packages/shared/src/i18n/locales/en.json`; the New spec
  dialog reuses the desktop's `SpecTypeToggle` and `SpecFlowPicker` (`packages/app-ui`), whose `specs.type.*`,
  `specs.flow.*` and `specs.designLevel.*` keys are listed in `SHARED_SPECS_KEYS` (`packages/shared/src/i18n/prefixes.ts`).
- **API contracts** (DSI-1): `src/specs/contracts/`, one part of the spec's page and a page of its own at
  `…/s/:slug/contract/:documentId`. The file is edited in the spec editor as source text; its checks and the reading view
  run in a worker (`contract-worker.ts`, `worker-client.ts`), which is loaded with the first contract that is opened.
  Tests: `contracts/__tests__/`, `e2e/specs/specs-api-contract.e2e.ts`.
- **Test cases from another tool, and rules of cases** (DBR-7): `src/specs/tests/`. `ImportCasesDialog.tsx` sends the file each time something is
  chosen and shows what the import would do (`import-model.ts`). `TestLinksPage.tsx` at `/:KEY/tests/links` lists the rules that the agent proposed,
  by feature (`?feature=<document id>`), to accept or decline many at once; `CaseRules.tsx` is the section on a case's page
  (`rules-model.ts`). Both are hidden while their switch is off and for somebody with a part of the project.
  Tests: `tests/__tests__/import.test.tsx`, `rules.test.tsx`, `e2e/specs/specs-test-imports.e2e.ts`.
- **Imported databases** (DBR-1.2): `src/specs/database/`. `DatabaseImports.tsx` is the section on the **Repositories** tab of
  the settings, `DatabasePanel` the lists on the Design page, and `DatabaseImportPage.tsx` a page of its own at
  `/:KEY/database/:importId`: a version with what came in, was hidden and could not be read, a file
  (`?file=<path>&commit=<commit>#L5-L9`), and what changed in it (`&before=<commit>`). The file is in the query, because the
  web server answers a path that ends in `.sql` with a file of the build.
  Tests: `database/__tests__/`, `e2e/specs/specs-database-import.e2e.ts`.
- **What uses a table or a routine** (DBR-4.2): `src/specs/code-uses/`. `CodeUsesPage.tsx` is the page at `/:KEY/uses`, whose
  question is in the query (`?repository=…&name=…&match=…&column=…&kind=…&tests=false`), so a link opens the same answer;
  `UsesPanel.tsx` is **Uses of** a name beside a rule's lines (`sources/`) and on a component's page (`design-docs/`). Both
  read through `UsesStore` (`store.ts`), which asks again by itself while the agent's machine starts or builds the graph,
  every 5 seconds for two minutes and every 15 after that, and not while the tab is hidden. Only **Start** wakes the machine.
  All of it is hidden while `cloud.code_graph` is off.
  Tests: `code-uses/__tests__/`, `e2e/specs/specs-code-uses.e2e.ts`.
- **Configuration tables** (DBR-2): `src/specs/config-tables/`. `ConfigTablesPage.tsx` at `/:KEY/config-tables` lists the imported tables and,
  below them, `Candidates.tsx`: the tables that the code reads like settings (`candidates-store.ts`, which waits for the agent's machine as
  the page about uses does, `code-uses/graph-question.ts`). `ConfigTablePage.tsx` at `/:KEY/config-tables/:tableId` shows the rows and the
  imports. `ImportTableDialog.tsx` imports and imports again: it sends the file to be looked through, shows what is left out, and sends
  it once more with what was chosen. A cell as a source is `sources/ConfigCellView.tsx`. While `specs.config_tables` is off the pages say so
  and the Design page has no link to them. The kind of a table chooses what its page shows (`IMPORT_WORDS` in `model.ts` has the words of an
  import): `FlagList.tsx` and `FlagReads.tsx` for feature flags (DBR-5), `JobPlan.tsx` for a plan of batch jobs (DBR-6), which holds the jobs in
  their order (`JobList.tsx`), the map and the measurements (`JobMap.tsx`) and the plan beside the code (`JobsCode.tsx`). `usePages.ts` reads
  views page by page for both. While `specs.job_plans` is off a plan shows its plain rows.
  Tests: `config-tables/__tests__/`, `sources/__tests__/config-cell.test.tsx`, `e2e/specs/specs-config-tables.e2e.ts`, `specs-feature-flags.e2e.ts` and
  `specs-batch-jobs.e2e.ts`.
- **Code that is probably never used** (DBR-8): `src/specs/unused-code/`. `UnusedCodePage.tsx` at `/:KEY/unused-code` shows what the last look
  found, so it opens without the agent's machine; the repository and the view are in the query. **Look** asks the code graph through
  `look-store.ts`, which waits for the machine as the page about uses does. `UsageLists.tsx` has the lists of what production called,
  `ImportListDialog.tsx` imports one (it warns of a period under 13 months, counted as the platform does), and `CodeList.tsx` shows the code by
  what is known of it, 50 at a time, with **Put back**. A run's page names the files that it left out (`recovery/RunView.tsx`). While
  `specs.unused_code` is off the page says so, and neither the Design page nor a run speaks of it.
  Tests: `unused-code/__tests__/`, `e2e/specs/specs-unused-code.e2e.ts`.
- **Inbox links:** `src/specs/notification-links.ts` registers the `specs.` prefix with WEB-15's links: a comment opens
  its document with `?thread=`, a work item its page, anything else naming a spec its document, a bad or missing value
  the next shorter address (project home, then the Specs home). It is imported by `routes.tsx` and by
  `notifications/runtime.ts`.
- **Organisation switch:** from a Specs page, the switcher goes to the other organisation's Specs home
  (`src/shell/org-switch.ts`).
- **Tests:** `src/specs/__tests__/` (unit, with `react-dom/server`; `platform-calls.test.ts` on the real platform client
  against a recorded `fetch`), `src/specs/tests/__tests__/` (the Tests tab), `e2e/specs/specs-projects.e2e.ts` and
  `e2e/specs/specs-tests.e2e.ts`. Specs journeys build their data with
  `e2e/specs/support/specs-fixtures.ts`: `specsTeam(browser, members)` (a fresh organisation with seeded people, each in
  a browser context of their own), `createProject`, `addProjectMember`, `createSpec`, `openSpec` and `specsPaths`.

## How the shared app is mounted

`src/pages/WorkspaceAppPage.tsx`, once per page load:

1. A connector gives the runner connection (`src/host/connectors/`): `dev-runner.ts` here, the token typed on the page and the
   WebSocket `ws://<page host>/__dev/runner`, which the development server proxies to the headless server; WEB-05 adds the
   platform's gateway.
2. `createWebHost` (`src/host/create-web-host.ts`) builds the client API the desktop preload builds, `buildClientApi` over
   `CHANNEL_MAP` on a `WsRpcClient` (`mode: 'remote'`, reconnecting, advertising the five client capabilities the tab answers),
   with every method given its web behaviour by `src/host/method-dispositions.ts` (see "Desktop-only methods" below).
   What a page only reads is asked again when the connection broke before its answer came (`src/host/reads-again.ts`): the page
   waits up to 15 seconds for the connection and then gets its answer, or the failure. A call that does something fails at once,
   because it may have been done.
3. `connectRunner` waits for the handshake. A refused token or an unreachable server shows the error screen with Retry.
4. The workspace is the address's `?ws=<slug>`, else the first one; with none, the shared app shows its own workspace creation.
   `switchWorkspace` tells the runner (`window:switchWorkspace`).
5. FND-03's `mountApp` installs the `AppHost`: the API above, `createWebHostCapabilities` (the web flags, and
   `isMethodAvailable` / `isSettingsPageAvailable` from the dispositions), the web logger and crash reporter, `filesPlatform: 'posix'`.
6. When the page goes (`pagehide`), the connection is closed. Another workspace is a full page load.

A crash while a shell page renders shows `CrashFallback` with Reload and reports it with the route's area; a crash inside the
shared app shows the shared app's own crash screen (its root boundary) and reports it through the same reporter.

## Desktop-only methods

The shared screens call about 860 methods on `window.electronAPI`. `src/host/method-dispositions.ts` (WEB-02) gives each one a
web behaviour, following RUN-10's channel table (`CLOUD_CHANNELS` in `packages/protocol/src/cloud-availability.ts`):

- **`browser`**: the tab answers it, one group per file in `src/host/methods/` (links in the click's call stack, the window and
  tabs, notifications with the browser's Notification API, the unread count in the title, edit commands, the colour theme per
  browser, crash report consent, downloads for "Save as", read-only shortcuts, the version question);
- **`runner`**: `buildClientApi` sends it to the runner unchanged;
- **`hidden`**: it rejects at once with `HostFeatureUnavailableError` (`code: 'host_unavailable'`, the method's name), logs one
  `[web-host]` line per method, and its controls are not shown: the screens ask FND-03's `isMethodAvailable(name)` and
  `isSettingsPageAvailable(id)`, never the runtime. A listener gives a no-op unsubscribe. The reason is one of `desktop-only`,
  `replaced-by-cloud`, `runner-channel` (with the channel that brings it back) or `later-issue` (with the issue).

The tab also answers what runner handlers ask of it (`src/host/client-capabilities.ts`): confirmations in the app's own dialog,
external links (a toast with "Open" when the browser blocks the tab), runner paths (a toast with "Copy path" until WEB-09), and
file picks, which upload each chosen file to `<workspace>/.nexgile/uploads/<uuid>/` through `file:uploadToWorkspace` and answer
with the runner paths (at most 70% of the runner's message limit until WEB-14).

**Adding a method:** add it to `ElectronAPI` and `CHANNEL_MAP` as usual. A remote-eligible channel needs nothing here (its
disposition comes from RUN-10's entry); a local-only channel needs a line in `LOCAL_ONLY_DISPOSITIONS`, and a method the preload
answers itself a line in `PRELOAD_ONLY_DISPOSITIONS` (the type check fails without it). A `browser` method needs its
implementation in a `methods/` group. `src/host/__tests__/method-coverage.test.ts` fails, naming the method, when any of this is
missing or disagrees with RUN-10's table (exceptions go in `KNOWN_RUN10_DIFFERENCES` with a link to a comment on RUN-10).

**How a hidden feature comes back:** a `runner-channel` method is offered as soon as RUN-10's table marks its `showWhenChannel`
runner and available and the runner registers it: no change here. A `later-issue` method changes its entry in the issue named.
On the development runner (no channel guard), methods marked `devRunner: 'runner'` (creating a workspace) go to the server.

`bun run apps/web/scripts/print-dispositions.ts` prints the table and writes `docs/cloud/features-in-the-browser.md`, the
person-facing page (`--check` fails when it is out of date; the coverage test checks it too).

In development and test builds `src/host/call-counter.ts` counts the calls that wait for the runner
(`window.__nexgileWebPendingCalls()`, used by the settings walk); the build guard fails when that name reaches a production chunk.

## Crash reports

`src/host/crash.ts`. Nothing leaves the browser without `NEXGILE_WEB_PUBLIC_SENTRY_DSN`, and nothing is loaded or sent until the
person agrees (the first-run question, Settings > App > Privacy or Account settings > Data and privacy, OPS-07; the answer is kept
per browser in `nexgile.web.crashReporting.v1`).
With both, each event goes through the app's
filter (`crashBeforeSend`) and then `scrubWebEvent`: no user, no cookies, no credential header, every address cut to origin and
route pattern (`/o/:orgSlug/agents/w/:workspaceId`) with query values replaced and the fragment dropped, the current path's
values replaced wherever they appear, and three tags: `route`, `area`, `release`.

## Supported browsers

The policy (`src/browser-support/policy.ts`, `SUPPORTED_BROWSERS`) and what happens outside it are in
[docs/cloud/supported-browsers.md](../../docs/cloud/supported-browsers.md) (WEB-12).

- **The feature check.** `src/main.tsx` runs `missingFeatures()` (`src/browser-support/check.ts`) right after `setupI18n`.
  With a required feature missing, `BrowserSupportGate` shows `UnsupportedBrowserPage` (strings `web.browser.unsupported.*`)
  instead of the shell, until the person chooses "Continue anyway", kept in the tab's `sessionStorage`
  (`nexgile.browser.continueAnyway`). The crash reporter gets the breadcrumbs `browser_unsupported` and
  `browser_continue_anyway` (category `browser`: the missing ids and the browser family, nothing else).
- **The fallback notice, the one string outside `en.json`.** A browser that cannot parse the ES2022 bundle never runs
  `main.tsx`, so no translation can load. `src/index.html` holds a short English notice (`#_unsupported`) inside `#root`
  after the loader, hidden until a CSS animation shows it after 15 seconds (no script, so the policy of WEB-10 needs no
  new hash). React replaces it with the loader when the app renders. Like the loader, it is not translated. When the
  program or its style sheet gets lost on the way, the lines of `firstFiles()` (`vite.config.ts`, packages/ui) ask for
  it again and write another sentence there; `build/csp-plugin.ts` adds their hash by itself.
- **Optional features.** A browser without `field-sizing: content` still grows the message boxes:
  `useFieldSizingFallback` (`packages/app-ui/src/renderer/hooks/`) in `ComposerTextarea`, the shared `Textarea` and the
  task board's two boxes. Desktop builds (Chromium) have the property, so the hook does nothing there.
- **Tests.** `src/browser-support/__tests__/` (each check, the page, the tab's choice, the breadcrumbs, the docs table, the
  notice), `packages/app-ui/src/renderer/hooks/__tests__/useFieldSizingFallback.test.ts`, and `e2e/browsers.e2e.ts` in
  every project.

## Dates, numbers, money and text

- **The format helpers.** `src/format.ts` makes every `Intl` formatter under `src/`: `formatDate`, `formatDateTime`,
  `formatRelative`, `formatNumber`, `formatMoney` (digits from the currency's minor unit), `formatBytes` (the desktop's
  1,024 steps and digits, the unit's name from `Intl`) and `formatList`, in the active language
  (`i18n.resolvedLanguage`) and the browser's time zone. Formatters are made once per language and options and cached; a
  language `Intl` refuses reads as English. A shell page never calls `toLocale…` or `new Intl.…` itself (a grep outside
  tests finds only `format.ts`); the shared screens (`packages/app-ui`) keep `getDateLocale`.
- **Time zones by their current name.** `browserTimeZone()` and `currentZoneName()` read the zone through
  `@nexgile/shared/utils/time-zone`, the one table of renamed zones (Chromium and WebKit answer `Asia/Calcutta` in
  Kolkata; the app stores and shows `Asia/Kolkata`). New workspace presets its zone with it, the time zone notice offers
  it, and the shared schedule dialogs store it.
- **No literal UI text.** `eslint-rules/no-literal-ui-text.cjs` (on for `src/`, not tests or the `/__dev` route) flags JSX
  text with a letter, a string written as a child, and literals in `aria-label`, `title`, `placeholder`, `alt` and
  `label`; its allow list holds only non-words, each with its reason. `<html lang>` follows `i18n.resolvedLanguage`
  (`src/html-lang.ts`). The fallback notice above is the one exception.
- **An effect does not give back what scrolling answers.** `eslint-rules/no-scroll-as-effect-end.cjs` (here and in the
  Runtime Console) flags `useEffect(() => box.current?.scrollIntoView())`: today's browsers answer a promise, and React
  would call it as the end of the effect, which stops the page. Braces around it are enough.
- **Budgets and the accessibility suite.** `quality/budgets.json` holds the web's bundle and runtime budgets;
  `docs/quality.md` ("Web app") lists the screens `e2e/accessibility.e2e.ts` scans, the keyboard journey, and how to
  raise a budget.

## Frames origin

Agents and people make HTML: creations, pages, app creations, HTML previews, HTML blocks in Markdown, SVG pictures and Office
previews. The desktop draws each in a sandboxed `srcdoc` frame of its own window. In a browser such a frame would take the policy
of the app page that holds it, the page with the person's signed-in session, so the web draws all of it on a separate site
instead (WEB-13): `<frames origin>/frame.html`, which holds no session, no API and no app code.

- **One component.** `IsolatedFrame` (`packages/ui/src/components/frames/`) replaces the ten `srcDoc=` frames. With no host set
  (the desktop) it renders the same `<iframe srcDoc …>` as before, attribute for attribute. `src/host/frames.ts`
  (`installWebFrames`, before `mountApp`; `ensureWebFrames` on a page that draws frames without the shared app, such as a
  spec document's prototype, EDT-3, which is never drawn without it) sets the frames origin, so in the web it renders
  `<iframe src="<frames origin>/frame.html#id=<32 hex>&app=<this page's origin>" sandbox="allow-scripts …" referrerpolicy="no-referrer">`: the caller's
  sandbox tokens plus `allow-scripts` (the frame host must run), never `allow-same-origin`.
- **The protocol, `nexgile-frame/v1`** (`packages/shared/src/artifacts/frame-protocol.ts`). The frame host
  (`frames/frame-host.ts`, the one inline script of `frame.html`) posts `ready` to the app origin the address names when it is
  one it was built with, and then takes a `render` only from it (an address without one: `ready` to each app origin it was built
  with, which Firefox and WebKit log as a console error for each origin that does not hold the frame); the app
  answers with one `render` `{ id, html, scripts, measure? }`; the host writes it with `document.open/write/close` and says
  `rendered`. The host takes a `render` only from its parent, from an app origin, with its id, and only once (anything else is
  ignored and counted); the app takes `ready`/`rendered` only from the frame's own window with its id. A new document is a new
  frame with a new id, so a page that navigated its own frame away never receives the next version.
- **Scripts.** `scripts: false` puts `<meta http-equiv="Content-Security-Policy" content="script-src 'none'">` first in the
  document, so none of the page's scripts run although the frame host does. `measure` (the script-free HTML preview) has the host
  report the page's size with the preview's own size message, which the overlay grows the frame to.
- **The kit** is served from `<frames origin>/kit/`: the artifact policy and the HTML previews name it where the desktop names
  `kit:` (`setArtifactFrameKitOrigin`), and the app's own document reads the kit's faces from there too
  (`setArtifactDocumentKitOrigin`), so no request names `kit:` in a browser.
- **When it fails.** A frame whose host never says `ready` within 10 s shows `web.frames.unavailable` with Retry; a document over
  20 MB (`MAX_FRAME_HTML_LENGTH`) shows `web.frames.tooLarge` and is never sent. Each kind is reported once per session to the
  crash reporter (`FrameProblemError`, tags `area: frames` and `problem`, the component and the size, never the content);
  development and test builds also keep the reports in `window.__nexgileWebFrameReports`.
- **Headers** (`frames/headers.ts`), the same from the dev server and in `dist-frames/_headers.json`. `frame.html`:
  `Content-Security-Policy` (the artifact frame policy with the kit on the frames origin, `connect-src 'none'`, plus
  `frame-ancestors <app origins>`), `Cache-Control: no-cache`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
  `Cross-Origin-Resource-Policy: cross-origin`, a `Permissions-Policy` with camera, microphone, geolocation, payment, usb and
  clipboard-read off. Kit files: `Access-Control-Allow-Origin: *` (module scripts from an opaque origin need it),
  `Cache-Control: public, max-age=3600`, `nosniff`, `no-referrer`, the resource policy. No response sets a cookie.
- **Running it.** `bun run --cwd apps/web dev` starts it on 5181 (`scripts/dev.ts`); alone: `bun run --cwd apps/web frames`. It
  stages the kit as the desktop ships it (`frames/kit-stage.ts`: the kit's files, the files it copies from installed packages and
  the app modules built from them) unless `NEXGILE_ARTIFACT_KIT_DIR` names one; every file is checked against the manifest's
  SHA-256 when read.
- **Building it.** `bun run web:build` ends with `build:frames` (`frames/build.ts`): `dist-frames/frame.html`, every kit file as
  the desktop serves it (a stylesheet with its fonts inlined) and `_headers.json` (path pattern to headers) for OPS-02. A kit file
  that differs from its manifest fails the build and nothing is written. Both origins are fixed at build time: with an `https:`
  frames origin, `NEXGILE_FRAMES_APP_ORIGINS` must name the environment's app origin, never `localhost`, `127.0.0.1` or `[::1]`.

  ```bash
  NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN=https://frames.example.test NEXGILE_FRAMES_APP_ORIGINS=https://app.example.test bun run web:build
  ```

  Production (OPS-02): a separate registrable domain (not a subdomain of the app's, so no cookie of the app's parent domain
  reaches it), HTTPS only, nothing else served on it, the headers of `_headers.json`.

What the frames origin can and cannot reach is in [docs/cloud/security.md](../../docs/cloud/security.md).

## Build guards

`build/guards.ts`, a Vite plugin on every build:

- fails, naming the module, when the bundle would include a file from `apps/electron/src` (the desktop's main process and
  preload code) or `apps/electron/resources` (the desktop's own resources; the theme JSON files and the artifact-kit manifest
  the shared app imports are in `packages/agent-resources` since FND-05). That the shared app has no Electron module, `ws` or
  Node built-in is FND-03's `bun run check:app-ui-browser`;
- fails when a production chunk holds the development connection's marker (`nexgile-dev-runner`), so the token form and its
  connection never ship, the call counter's global (`__nexgileWebPendingCalls`) or the frame reports' global
  (`__nexgileWebFrameReports`);
- fails a `production` or `staging` build (`NEXGILE_ENV`) that sets `NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS`, so the AI
  connection form never accepts a local model address outside development (WEB-06);
- writes `dist/bundle-report.json`: the shell's initial JS and CSS (raw and gzip), the shared app's chunk group, the locale
  chunk the shell loads at start on its own line, and the shared app's locale chunk (WEB-12, `build/locale-split.ts`: the
  shell's start holds only the strings its code names; the workspace page loads the rest before it mounts the app).

## Security headers and policy

WEB-10. `build/security-headers.ts` builds the app page's Content Security Policy and headers, and `build/csp-plugin.ts`
(`webSecurity()`, in `vite.config.ts`) applies them:

- `vite build` hashes the one inline script of `index.html` (the theme, before first paint) and writes `dist/_headers.json`:
  `/*` gets the policy, `nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-origin`,
  `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `X-Frame-Options: DENY`, the Permissions-Policy and
  `Cache-Control: no-cache` (and HSTS for an `https:` frames origin); `/assets/*` then replaces `Cache-Control` with a year,
  `immutable`, and `/button/*` (every released version of the feedback button for customers' own pages, BTN-2,
  `build/feedback-button.ts`) may be loaded and read by any page. Every pattern that matches a path applies in order, a later value replacing an earlier one: the CDN (OPS-02)
  and `web:serve` read it so. The build fails when `index.html` has an inline event handler, a `javascript:` URL, an element
  that loads from another origin or a policy `<meta>` tag, and when a stylesheet loads from another origin.
- The policy: `script-src 'self' 'wasm-unsafe-eval' '<the hash>'` (no inline script, no eval; WebAssembly for Shiki), styles
  `'self' 'unsafe-inline'` and `<frames origin>/kit/` (the kit's font stylesheets that artifact views link), fonts
  `'self' data:` and the kit, images also `data: blob: https:`, `connect-src 'self'` (the API and the gateway WebSocket) and
  `<frames origin>/kit/`, `frame-src <frames origin>`, `frame-ancestors 'none'`, `object-src` and `base-uri 'none'`,
  `form-action 'self'`. The Sentry DSN's origin and object storage join `connect-src` only when they are set.
- The development server sends a looser policy (`'unsafe-inline' 'unsafe-eval'` for React Refresh, `ws:` for HMR), never
  written to a file; `vite preview` sends `_headers.json`.
- `src/no-eval.ts` (imported first by `main.tsx`) turns off what would compile code under the policy: zod's compiled
  parsers (one zod for the page: `resolve.dedupe`), filtrex's compiled view expressions (an interpreter reads the same
  language) and pdf.js's compiled fonts. A probe for eval is itself reported as a violation.
- Fonts are the app's own (`src/fonts.css`: Inter and JetBrains Mono from `@fontsource-variable/inter` and
  `@fontsource/jetbrains-mono`, OFL-1.1, notices in `dist/licenses/fonts.txt`): the page requests no third-party host.
- Voice input has no local Whisper model on the web (`localSpeechModel: false`; its model comes from huggingface.co): the
  button says `web.voice.noTranscriber` when no AI connection can transcribe.
- The suite's `cspGuard` (`e2e/support/guards.ts`) fails a test on any violation the app's pages report.
- `src/security/csp-reporter.ts` reports what the policy refused to the crash reporter, as `csp_violation` with the tags
  `area: security`, `directive` and `blocked_origin` (an origin, a keyword such as `inline` or `eval`, or a scheme), once per
  directive and origin and at most 20 per page load; never an address, a path or a code sample.
- Signing out (`src/security/clear-browser-data.ts`, from the session store, in every tab) removes the shared app's workspace
  data (`craft-` keys, `craft-theme` kept), the tab's `sessionStorage` (a pending invitation kept) and Cache Storage before the
  page leaves; the web app's own per-browser choices (`nexgile.web.*`) stay.
- The browser tests (`e2e/security/`, tag `@security`), the corpus as a chat answer (`e2e/dev-runner/security.e2e.ts`), CI's
  ZAP scan (`security/check-zap.ts`) and how to read a violation report: [docs/cloud/security.md](../../docs/cloud/security.md).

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
