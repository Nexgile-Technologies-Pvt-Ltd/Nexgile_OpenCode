# @nexgile/app-ui

**Product:** shared by the desktop app (product 1) and the web app for cloud and specs (products 2 and 3).

The app's screens and their client-side plumbing, moved out of `apps/electron/src` so a second host (`apps/web`) can use them:

| Folder | What it is | Moved from |
|--------|------------|------------|
| `src/renderer` | The React app: screens, atoms, hooks, actions, playground | `apps/electron/src/renderer` |
| `src/shared` | Client-side types, routes, settings registry, menu schema | `apps/electron/src/shared` |
| `src/transport` | RPC client side: `buildClientApi`, `CHANNEL_MAP`, codec, and re-exports of `WsRpcClient` / `WsRpcServer` from `@nexgile/server-core` | `apps/electron/src/transport` |

The move kept every file at the same depth, so relative imports inside these folders, and the CSS `@source` and `@import` paths in
`src/renderer/index.css`, did not change.

## How the desktop app uses it

- `apps/electron/vite.config.ts` builds the renderer from `packages/app-ui/src/renderer` into `apps/electron/dist/renderer`.
  The `@` alias points at `packages/app-ui/src/renderer`; `@config` still points at `packages/shared/src/config`.
- The Electron main process and preload import `@nexgile/app-ui/shared/<file>` and `@nexgile/app-ui/transport/<file>`
  (extensionless; the `exports` map in `package.json` adds `.ts`). Tests that reach into the renderer import
  `@nexgile/app-ui/renderer/<path>.ts(x)` with an explicit extension.
- Theme JSON files and the artifact-kit manifest live in `packages/agent-resources/resources` (`@nexgile/agent-resources`, FND-05);
  two renderer files import them from there: `src/renderer/context/ThemeContext.tsx` globs the themes by relative path
  (`import.meta.glob` takes no package name) and `src/renderer/pages/settings/ArtifactKitLicences.tsx` imports
  `@nexgile/agent-resources/resources/artifact-kit/manifest.json`.

## Commands

```bash
bun run typecheck             # from this folder, or `bun run typecheck:app-ui` from the repo root
bun run lint                  # same rules as apps/electron (eslint.config.mjs re-exports them)
bun test packages/app-ui      # from the repo root; the browser smoke test needs `npx playwright install chromium`
bun run check:app-ui-browser  # from the repo root: the app UI bundles for a plain browser (see "Hosts")
```

## Hosts

The same screens run in more than one host: the desktop app (Electron), the web app (`apps/web`, WEB-01) and the test host. What
differs between them is handed to the app once, as an `AppHost` (`src/renderer/host/types.ts`), by the entry that mounts it:

```ts
interface AppHost {
  api: ElectronAPI                 // the client API (buildClientApi over CHANNEL_MAP on the host's RPC client)
  capabilities: HostCapabilities   // what the host offers (the flags below)
  logger: HostLogger               // where log lines go
  crash: CrashReporter             // where crash reports go
  filesPlatform: 'posix' | 'win32' // the OS where the workspace's files live and commands run
  hotkeyDefaults?: ActionOverrides // host default shortcuts, between the person's overrides and each action's own (WEB-12)
}
```

**Installing a host.** An entry calls `mountApp(host, rootElement)` (`src/renderer/mount.tsx`). It installs the host
(`installAppHost`), starts the crash reporter with the app's crash filter (`host/crash-filter.ts`: drops known-harmless console
messages, redacts secrets in headers and breadcrumbs), sets up i18n, then loads and renders `AppRoot`. A crash reporter whose `init`
throws is logged once and the app renders without crash reports. The host is installed once: a second `installAppHost` throws
"App host already installed", and `getAppHost()` before any install throws "App host not installed". Code reads it with
`getAppHost()` (or `peekAppHost()` where it may run before a mount, such as `lib/logger.ts`), and screens with
`useHostCapabilities()`. `window.electronAPI`, which about 1,400 call sites use, is set to `host.api` when the page has none; the
desktop preload has already set it read-only to the same object, so on desktop it stays as it is.

| Host | Created by | Entry |
|------|------------|-------|
| Desktop | `createDesktopHost()` (`host/desktop/`): the preload's `window.electronAPI`, electron-log, Sentry's Electron SDK, every flag on | `src/renderer/main.tsx` |
| Test | `createTestHost(options?)` (`host/test/`): the real client API on an in-memory RPC stub with fixed answers for the calls the shell makes at start and on Settings > App (a channel with no answer resolves to `undefined` and logs `[test-host] no answer for <channel>` once), console logger, no-op crash reporter, every flag off, `posix` | `host/test/entry.tsx` |
| Artifact pages in a browser | `createBrowserPageHost(api)` (`host/browser-page.ts`): console logger, no-op crash reporter, every flag off | `src/renderer/artifact-web.tsx` |
| Web | WEB-01 / WEB-02 | `apps/web` |

**Which files may import Electron modules.** Only the files under `src/renderer/host/desktop/` (and tests) may import `electron`,
`@sentry/electron` or `electron-log`; `git grep -n "@sentry/electron\|electron-log" packages/app-ui/src` lists nothing else.
Everything else reaches logging through `lib/logger.ts` (the host's logger) and crash reports through `getAppHost().crash`.
`bun run check:app-ui-browser` builds the test entry for a plain browser (Vite library mode, no Node polyfills) and fails on any
Electron module, `ws` or Node built-in (`fs`, `path`, `os`, `child_process`, `crypto`, any `node:` module) in the module graph or
the output; `host/test/mount.browser.test.ts` serves that build in headless Chromium and fails on any page error, console error,
unanswered call or request to another host, and opens Settings > App with each value of `appUpdates` and of
`isMethodAvailable('setBackgroundSettings')` (page queries `?on=appUpdates`, `?hideMethods=setBackgroundSettings`).

**Capability flags.** Each flag says what the host offers; a flag that is off hides what needs it. The desktop host has every flag
on, so the desktop app shows everything as before.

| Flag | Off hides | Read today by |
|------|-----------|---------------|
| `localFolders` | Local files by path: folder pickers, `thumbnail://` thumbnails (previews come as data URLs instead), show in folder, open a path | session files panel (`FileThumbnail`); `AppSettingsPage` (Open-source notices, the installed app's licences folder) |
| `nativeDialogs` | OS open and save dialogs | WEB-02 |
| `browserPane` | The built-in browser panel | WEB-02 |
| `terminal` | The terminal | WEB-02 |
| `languageServers` | Language servers in the code editor | WEB-02 |
| `debugger` | The debugger | WEB-02 |
| `editorExtensions` | The extensions host and VS Code import | WEB-02 |
| `officeAddins` | Office add-ins | WEB-02 |
| `windowControls` | Caption buttons, zoom, vibrancy, window menus | `AppRoot` (Windows caption buttons, and the title row floating layers keep clear of them: `host/root.ts`) |
| `appUpdates` | Settings > App update controls (check, channel, install a version, update ready) | `AppSettingsPage` |
| `osNotifications` | OS notifications | WEB-02 |
| `computerUse` | Computer use | WEB-02 |
| `localOAuthCallback` | Provider sign-ins that need a localhost callback | WEB-02 |

Two functions complete the flags: `isMethodAvailable(name)` is false for a client method the host does not implement (Settings >
App shows its Background section only when `setBackgroundSettings` is available), and `isSettingsPageAvailable(id)` is false for a
settings page the host hides. Every list of settings pages (app menu, mobile menu, settings window and navigator) reads them
through `useSettingsPages()` / `useSettingsMenuItems()` (`host/settings-pages.ts`), so a host hides a page by answering false.
A new flag is added to `HostCapabilities` with its desktop value by the issue that needs it, never in one host only.

**Which question each check answers.**

- `useHostCapabilities()` answers "does this host offer it": a desktop feature the web host has no way to provide (a local
  folder picker, app updates, caption buttons). It never changes while the app runs.
- `window.electronAPI.isChannelAvailable(channel)` answers "does the server offer this channel": a feature the connected server may
  or may not have (an older server, a server with a feature turned off). It is a question about the server, not the host (RUN-10).

**Privacy.** The desktop crash reporter keeps its consent gate in the main process (`apps/electron/src/main/crash-reporting.ts`);
the test and no-op reporters send nothing. A web host must send nothing, no crash report and no analytics, until WEB-01 or WEB-02
adds its own consent; until then it uses `NOOP_CRASH_REPORTER` (`host/console.ts`).

## Not done yet

- The screens still call `window.electronAPI`; `installAppHost` sets it to the host's API. Renaming it is a separate change.
- See [the platform restructure plan](../../docs/platform-restructure-plan.md), sections 5.4 and 6.
