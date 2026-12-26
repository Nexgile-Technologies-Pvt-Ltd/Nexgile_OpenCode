# Merging upstream Craft Agents releases

Nexgile Code is based on [Craft Agents](https://github.com/craft-ai-agents/craft-agents-oss) and merges its releases about every nine days (decision D1 in [`platform-restructure-plan.md`](platform-restructure-plan.md), section 9). This repository has moved folders that upstream still has at their old paths, and removed some that upstream still ships. A merge done with Git's default settings puts a file that upstream added in a moved folder at the old path, where the desktop build silently ignores it. This guide is how to merge an upstream release safely into the current layout.

> **Every folder move adds its row to the [rename map](#rename-map) in the same commit** (FND-04, FND-05 and any later move). Every path removed on purpose while upstream still has it goes into [Removed here, still upstream](#removed-here-still-upstream). `bun run upstream:check` reads both tables from this file.

## Quick reference

```bash
# once per clone
git remote add upstream https://github.com/craft-ai-agents/craft-agents-oss.git
# every merge: fetch upstream tags under upstream-tags/ (never with --tags)
git fetch --no-tags upstream '+refs/tags/*:refs/tags/upstream-tags/*'
bun run upstream:check upstream-tags/v0.16.2          # dry run, changes nothing
git switch -c upstream/v0.16.2
git -c merge.directoryRenames=true -c merge.renames=true -c merge.renameLimit=0 -c diff.renameLimit=0 \
    -c merge.conflictStyle=zdiff3 merge --no-ff -X find-renames=20% upstream-tags/v0.16.2
```

## Git settings

Pass these with `-c` on every upstream merge command (the check script sets them itself). Do not put them in the repository's committed config: they belong to this procedure, and other merges in this repository do not need them.

| Setting | Why |
|---|---|
| `merge.directoryRenames=true` | A file upstream adds to a folder this repository moved lands at the new path. Git's default (`conflict`) also moves it, but reports a `CONFLICT (file location)` for each one (51 extra conflicts for v0.16.2). |
| `merge.renames=true` | Git's default, set explicitly so that a global setting cannot turn rename detection off. |
| `merge.renameLimit=0` and `diff.renameLimit=0` | No limit on rename detection. The folder reorganisation `cc05c931` renamed 1,136 files; `git diff -M 23ba701e cc05c931` skips exhaustive rename detection unless the limit is at least 3,161. |
| `merge.conflictStyle=zdiff3` | Conflict markers show the merge base too, which makes "who changed what" readable. |

Pass `-X find-renames=20%` to `git merge` too (the check script passes it to `git merge-tree`). Git pairs a deleted file with an added one as a rename only from 50% similarity, so a file this repository moved and also changed a lot is not paired, and upstream's next edit to it stops as a modify/delete at the old path. FND-04's move of `packages/shared/src/protocol/` showed it: `channels.ts` is 24% and `routing.ts` 41% like upstream's. Merging v0.16.2 into `main` as it was before that merge (`96fffc4e`) gave 73 conflicts and 5 files at old paths; with the move added, 75 and 7 at Git's 50%, and 71 and 1 at 20%. At 20%, upstream's edits merged into `packages/protocol/src/channels.ts` and `routing.ts`, and into four files the `cc05c931` reorganisation had left at old paths (`ChatPage.tsx`, `shared/types.ts`, `transport/channel-map.ts`, `ipc-channels.test.ts`); `channels.ts`, `routing.ts`, `ChatPage.tsx` and `channel-map.ts` merged without a conflict and came out identical to `FND-07 M2/2`'s.

`git merge-tree --write-tree`, which the check script uses, needs Git 2.38 or newer; `-X` on `git merge-tree` needs Git 2.42 or newer, and `--base` needs `git merge-tree --merge-base` (Git 2.40 or newer).

## Rename map

Folders this repository moved that upstream still has at their old paths. One row per prefix; a prefix ending in `/` is a folder. The check script reads the rows between the markers, so keep the four columns and put each path in backticks.

<!-- rename-map:start -->
| Old path (upstream) | New path (this repository) | Since | Issue |
|---|---|---|---|
| `apps/electron/src/renderer/` | `packages/app-ui/src/renderer/` | `cc05c931` | folder reorganisation |
| `apps/electron/src/shared/` | `packages/app-ui/src/shared/` | `cc05c931` | folder reorganisation |
| `apps/electron/src/transport/` | `packages/app-ui/src/transport/` | `cc05c931` | folder reorganisation |
| `apps/electron/resources/docs/` | `packages/agent-resources/resources/docs/` | 2026-11-29 | FND-05 (#440) |
| `apps/electron/resources/permissions/` | `packages/agent-resources/resources/permissions/` | 2026-11-29 | FND-05 (#440) |
| `apps/electron/resources/scripts/` | `packages/agent-resources/resources/scripts/` | 2026-11-29 | FND-05 (#440) |
| `apps/electron/resources/themes/` | `packages/agent-resources/resources/themes/` | 2026-11-29 | FND-05 (#440) |
| `apps/electron/resources/tool-icons/` | `packages/agent-resources/resources/tool-icons/` | 2026-11-29 | FND-05 (#440) |
| `apps/electron/resources/config-defaults.json` | `packages/agent-resources/resources/config-defaults.json` | 2026-11-29 | FND-05 (#440) |
| `packages/shared/src/protocol/` | `packages/protocol/src/` | 2026-12-02 | FND-04 (#425) |
<!-- rename-map:end -->

A later move of an upstream folder adds its row when it lands. FND-05 moved only the upstream folders listed above with rows; the other agent-facing folders it moved (`artifact-kit`, `modes`, `skills`, `policy`, `workflow-recipes`) exist only in this repository and need none. `packages/shared/src/specs`, `packages/shared/src/steering` and `packages/shared/src/modes/plan-review.ts`, whose pure parts FND-06 moved to `packages/spec-model/src/` (one-line re-exports stay at the old paths), are not upstream files and need no row.

## Removed here, still upstream

Paths this repository removed on purpose that upstream still has. A merge brings back any file upstream changed or added under them; delete it again. `scripts/__tests__/desktop-only-scope.test.ts` fails if one of the first nine comes back.

<!-- removed-paths:start -->
| Path | Removed in | Reason |
|---|---|---|
| `apps/webui/` | `b238e06a` | desktop-only product, issue #7 |
| `apps/viewer/` | `b238e06a` | desktop-only product, issue #7 |
| `packages/messaging-gateway/` | `b238e06a` | desktop-only product, issue #7 |
| `packages/messaging-whatsapp-worker/` | `b238e06a` | desktop-only product, issue #7 |
| `packages/server-core/src/webui/` | `b238e06a` | desktop-only product, issue #7 |
| `Dockerfile.server` | `b238e06a` | desktop-only product, issue #7 |
| `scripts/build-server.ts` | `b238e06a` | desktop-only product, issue #7 |
| `scripts/install-server.sh` | `b238e06a` | desktop-only product, issue #7 |
| `scripts/build-wa-worker.ts` | `b238e06a` | desktop-only product, issue #7 |
| `packages/shared/src/i18n/locales/de.json` | `95f129bc` | English only (`packages/shared/src/i18n/registry.ts`) |
| `packages/shared/src/i18n/locales/es.json` | `95f129bc` | English only |
| `packages/shared/src/i18n/locales/hu.json` | `95f129bc` | English only |
| `packages/shared/src/i18n/locales/ja.json` | `95f129bc` | English only |
| `packages/shared/src/i18n/locales/pl.json` | `95f129bc` | English only |
| `packages/shared/src/i18n/locales/zh-Hans.json` | `95f129bc` | English only |
<!-- removed-paths:end -->

Single files deleted here on purpose (for example `apps/electron/src/renderer/components/app-shell/input/CodingWorkspacePanel.tsx`, deleted in `f1068e14`) are not listed: they come back as modify/delete conflicts when upstream edits them, and [the conflict rules](#conflict-rules) say what to do.

## Procedure

1. **Add the upstream remote** (once per clone) and fetch its tags under `upstream-tags/`:

   ```bash
   git remote add upstream https://github.com/craft-ai-agents/craft-agents-oss.git
   git fetch --no-tags upstream '+refs/tags/*:refs/tags/upstream-tags/*'
   ```

   Upstream tags are named `vX.Y.Z`, the same pattern as this app's release tags, and `.github/workflows/release.yml` builds and publishes on any pushed `v*` tag. Keeping upstream tags under `upstream-tags/` (a tag named `upstream-tags/v0.16.2` does not match `v*`) means they can never start a release. Never run `git fetch upstream --tags`, and never `git push --tags`: push branches and release tags by name only. DSK-04 relies on this.

2. **Pick the release.** List the newest tags with `git tag -l 'upstream-tags/*' --sort=-v:refname | head` and read the release's changelog on the upstream repository's releases page. Merge the newest release; releases skipped since the last merge come with it.

3. **Dry run.** On an up-to-date `main`, run `bun run upstream:check upstream-tags/<version>` and read the report ([below](#the-check-script)). Keep it: the merge commit message and the issue need its numbers.

4. **Merge on a branch.** Announce a freeze on `main` if the merge will take more than a few minutes (a comment on the tracking issue #367 starting with `MAIN FREEZE`; end it with `MAIN FREEZE ENDED`). Then:

   ```bash
   git switch main && git pull --rebase origin main
   git switch -c upstream/<version>
   git -c merge.directoryRenames=true -c merge.renames=true -c merge.renameLimit=0 -c diff.renameLimit=0 \
       -c merge.conflictStyle=zdiff3 merge --no-ff -X find-renames=20% upstream-tags/<version>
   ```

5. **Resolve the conflicts** with [the conflict rules](#conflict-rules). Delete anything re-added under a removed path (`git rm -r <path>`). Before committing, `git ls-files apps/electron/src/renderer apps/electron/src/shared apps/electron/src/transport` (and the other old paths of the rename map) must print nothing.

6. **Install and run every check** on Linux (the Windows and macOS jobs run in CI once FND-02 is in):

   ```bash
   bun install                       # regenerates bun.lock after the version conflicts
   bun run validate:ci
   bun run lint
   bun test
   bun test scripts/__tests__/desktop-only-scope.test.ts
   bun run electron:build
   xvfb-run -a -s "-screen 0 1440x900x24" bun run test:e2e
   ```

   Compare each result with the same command on `main` before the merge (and with DSK-11's list of known failures): the merge may fix failures, never add them.

7. **Check the version files.** `bun run check-version` must pass, and the app version must be the one `main` had: upstream merges change `apps/electron/package.json` and the other manifests (for example in `f206c9aa`), and this app keeps its own version (DSK-04 owns versioning).

8. **Check what the merge brought in** before pushing:
   - **Nexgile's hosts stay.**
     `git grep -c "thecraftagents.com" -- ':!docs' ':!apps/electron/e2e' ':!**/__tests__/**' ':!**/*.test.ts'` prints nothing.
     `apps/electron/electron-builder.yml` `publish.url` is still `https://code.nexgile.com/releases/latest` (upstream has `https://thecraftagents.com/electron/latest`).
     Crash reporting still reads `NEXGILE_SENTRY_DSN` (`apps/electron/src/main/crash-reporting.ts`; upstream reads `SENTRY_ELECTRON_INGEST_URL`).
     `apps/electron/e2e/updates.e2e.ts`, which asserts that `main.log` never names `thecraftagents.com`, passes.
   - **Electron stays.** The root `package.json` `electron` version and `electronVersion` in `apps/electron/electron-builder.yml` are the ones `main` had (DSK-17 owns Electron upgrades).
   - **Dependencies.** List every package whose version changed, with old version, new version and licence (from the package's `package.json` in `node_modules`), for the merge commit message:

     ```bash
     git diff main HEAD -- package.json 'apps/*/package.json' 'packages/*/package.json'
     ```

     Run `bun audit --audit-level=high --json` on `main` before the merge and on the merge branch. The branch adds no high or critical advisory, or the merge commit message names each new one with the reason it is accepted.
   - **The check is clean.** `bun run upstream:check upstream-tags/<version>` on the merge commit reports `conflicts: 0, at old paths: 0, removed paths re-added: 0`.

9. **Push and announce.** The merge commit's message lists every file resolved by hand (with what was kept) and the dependency list of step 8. Push the branch to `main` by name: `git push origin upstream/<version>:main`. Do not rebase the merge commit: a rebase flattens it and loses its second parent, the upstream tag. If `main` moved during the merge despite the freeze, the push is rejected; then run `git pull --no-rebase origin main` on the branch (it merges `main` into it), re-run step 6 for what the new commits touch, and push again. End the freeze, tell the people with open branches to rebase onto `main`, and add a line to the [merge log](#merge-log).

## Conflict rules

- **Product names, paths and i18n keys:** keep this repository's.
- **Logic:** take upstream's changes, applied to this repository's code.
- **A file under a removed path** (including the removed locale files): delete it.
- **A file upstream added to a moved folder:** keep it at the new path (`merge.directoryRenames=true` does this; the check reports any that stay behind).
- **`packages/shared/src/i18n/locales/en.json`:** take both sides, keep this repository's wording for keys it renamed, then run `bun run sort-locales` and the four i18n lints (`bun run lint:i18n:parity`, `lint:i18n:sorted`, `lint:i18n:coverage`, `lint:i18n:prefixes`).
  - **A new upstream top-level prefix** fails `lint:i18n:prefixes` until it is registered in `packages/shared/src/i18n/prefixes.ts` with its owner. The owner is `shared` when `packages/app-ui` or `packages/ui` uses it, and `desktop` when only `apps/electron` does (`packages/shared/src/i18n/README.md`).
  - **Upstream keys under a new `specs.<group>`** are desktop spec-panel keys: register the group as `desktop` in `SPECS_GROUPS`. If the name is already one of the Specs product's groups, rename upstream's keys into a desktop group instead, and say so in the merge commit message.
- **Version fields and `bun.lock`:** keep this repository's versions; after the other conflicts are resolved, take `main`'s `bun.lock` (`git checkout HEAD -- bun.lock`) and regenerate it with `bun install`.
- **Electron stays:** keep this repository's `electron` in the root `package.json` and `electronVersion` in `apps/electron/electron-builder.yml`, even when upstream changes them (upstream pins Electron 39, which has no security fixes since May 2026); `docs/release.md` "Electron" says when this repository moves (DSK-17).
- **A file the merge leaves at its old path as a modify/delete conflict** (the check lists it under "at an old path"): rename detection did not pair it with its new path, usually because this repository changed it a lot since the merge base. Apply upstream's change to the new path by hand:

  ```bash
  git show <merge-base>:apps/electron/src/<path> > /tmp/base
  git show upstream-tags/<version>:apps/electron/src/<path> > /tmp/theirs
  git merge-file packages/app-ui/src/<path> /tmp/base /tmp/theirs   # then resolve the markers it leaves
  git rm --cached apps/electron/src/<path> && rm apps/electron/src/<path>
  ```

  `bun run upstream:check` prints the merge base on its second line.
- **A file this repository deleted on purpose** (such as `CodingWorkspacePanel.tsx`): keep it deleted, read upstream's change (`git diff <merge-base> upstream-tags/<version> -- <old path>`), port only what still applies to the file that replaced it, and say so in the merge commit message.
- **Every file resolved by hand** goes into the merge commit message, with one line on what was kept.
- **Host gates in `packages/app-ui`** (FND-03, WEB-02): keep them when upstream changes the code around them. They are the only changes this repository makes to the shared screens for the web app, so a resolved file must still have each one; see [Host gates in app-ui](#host-gates-in-app-ui).
- **Files in the browser** (WEB-09): thumbnails go through `useFileThumbnail` and the preview overlays show the too-large state; a resolved file keeps both; see [Files in the browser](#files-in-the-browser).
- **Frames** (WEB-13): every frame of agent- or person-made HTML is an `IsolatedFrame`; a resolved file keeps it, and an upstream `<iframe srcDoc=…>` added to a shared component becomes one; see [Frames in the shared components](#frames-in-the-shared-components).
- **Browsers, paths and shortcuts** (WEB-12): growing text boxes keep `useFieldSizingFallback`, host paths keep `HOST_PATH_SEP` and `hostIsWindows`, and default keys go through `defaultHotkeyOf`; see [Browsers, paths and shortcuts](#browsers-paths-and-shortcuts).

## Host gates in app-ui

The web app (`apps/web`) hides what the cloud does not offer through the installed host, never through `getRuntimeEnvironment()` checks: `useHostCapabilities().isMethodAvailable(name)` and `isSettingsPageAvailable(id)` in components, and `hostOffersMethod(name)` and `hostShowsSavedFiles()` (`packages/app-ui/src/renderer/host/index.ts`) in code outside components. All of them answer `true` on the desktop, so a gate never changes the desktop app. When upstream adds a control to one of these files that calls a desktop-only method, gate it the same way and give the method a disposition in `apps/web/src/host/method-dispositions.ts` (the web app's type check fails until it has one).

| File (under `packages/app-ui/src/renderer/`) | Gate added by WEB-02 |
|---|---|
| `host/index.ts`, `host/types.ts` | `hostOffersMethod`, `hostShowsSavedFiles`, and `notificationState` on the capabilities |
| `App.tsx`, `components/onboarding/ReauthScreen.tsx` | "Reset" (`logout`) only when offered; a chat link opens a new tab when there is no built-in browser (`browser-pane:create`) |
| `components/settings/SettingsModal.tsx`, `components/app-shell/MainContentPanel.tsx`, `components/settings/UnavailableSettingsPage.tsx` | a hidden settings page (`?route=settings/office`) opens Settings > App with a notice |
| `components/app-menu/DesktopAppMenu.tsx`, `components/app-menu/available-items.ts`, `components/app-shell/SidebarNavMenus.tsx`, `components/app-shell/AppShell.tsx` | menu items (Quit, zoom, developer tools, updates, logs, What's New, Output, feedback) only when their method or page is offered |
| `pages/settings/AppSettingsPage.tsx` | update, background, keep awake and proxy sections by method; the notification switch's browser permission notes |
| `pages/settings/PermissionsSettingsPage.tsx`, `PluginsSettingsPage.tsx`, `ClaudeCodeSyncSection.tsx`, `ComputerUseSettings.tsx`, `components/SandboxSettings.tsx`, `components/CrashReportingConsent.tsx` | trusted folders, plugin folder, Claude Code sync, computer use, command sandbox and credential storage only when their method is offered |
| `components/settings/SettingsPage.tsx`, `components/ui/scroll-area.tsx`, `pages/settings/ShortcutsPage.tsx` | the read-only shortcuts page scrolls by keyboard (`focusableWhenReadOnly`) |
| `components/app-shell/SessionMenuParts.tsx`, `CompactSessionMenu.tsx`, `chat-header/ChatExportMenu.tsx`, `components/pages/PageView.tsx`, `hooks/useSessionMenuActions.ts`, `components/projects/threads/ProjectOverview.tsx` | "Export as PDF" only with `savePdfFile`; "Show in folder" after a save only with local folders |
| `components/projects/CreateProjectDialog.tsx`, `components/projects/ProjectLibrary.tsx`, `components/app-shell/input/FreeFormInput.tsx` | the runner's folder browser in remote mode; no "Add folder" without local folders; no folder trust check without `isFolderTrusted` |
| `components/specs/SpecMenu.tsx`, `lib/extensions.ts`, `hooks/useOnboarding.ts` | spec "Open in editor" and "Show in folder", the extension host and the Git Bash check only when offered |
| `artifact-web.tsx`, `lib/browser-download.ts`, `lib/host-toast.ts` | "Save as" as a browser download shared by both browser entries; the web host's toasts reach the app's own toaster |

## Frames in the shared components

WEB-13 changed each `srcDoc=` frame of the shared components into `IsolatedFrame` (`packages/ui/src/components/frames/`): the element name, `srcDoc` moved to `html`, and `scripts` (whether the content may run scripts) added; the other props are as upstream wrote them. On the desktop `IsolatedFrame` renders the same `<iframe srcDoc …>` attribute for attribute; in the web it draws the document on the frames origin. When upstream changes one of these frames, keep `IsolatedFrame` and carry the change over to its props. When upstream adds a `srcDoc=` frame in `packages/app-ui/src` or `packages/ui/src` (`grep -rn 'srcDoc=' packages/app-ui/src packages/ui/src` lists only `playground/registry/oauth.tsx` and `IsolatedFrame.tsx` itself), make it an `IsolatedFrame` with the right `scripts`.

| File | Frame | `scripts` |
|---|---|---|
| `packages/app-ui/src/renderer/components/artifacts/ArtifactCompare.tsx` | an app's two built pages | `true` |
| `packages/app-ui/src/renderer/components/artifacts/renderers/HtmlArtifactRenderer.tsx` | an older version, a card, an app's built page | `true` |
| `packages/app-ui/src/renderer/components/deliverables/DeliverablePreviewOverlay.tsx` | a page a turn wrote; an Office preview | `true`; `false` |
| `packages/app-ui/src/renderer/components/pages/PageFrame.tsx` | a live page or creation | `kind !== 'static'`, or a static page whose parts the person points at (its policy lets the viewer's two scripts run, by hash) |
| `packages/ui/src/components/artifacts/renderers/SvgArtifactRenderer.tsx` | an SVG creation | `false` |
| `packages/ui/src/components/chat/OfficeFileCards.tsx` | an Office card's thumbnail | `false` |
| `packages/ui/src/components/markdown/MarkdownHtmlBlock.tsx` | an HTML block in Markdown | `false` |
| `packages/ui/src/components/overlay/HTMLPreviewOverlay.tsx` | an HTML preview (`measure` when script-free) | `allowScripts` |

WEB-13 also changed, outside the frames: `packages/ui/src/components/overlay/html-preview-frame.ts` (the kit origin in the preview's policy), `packages/ui/src/components/artifacts/artifact-theme.ts`, `canvas/canvas-fonts.ts` and `charts/dashboard-style.ts` (kit files through `artifactDocumentKitUrl`), and `MarkdownHtmlBlock.tsx`'s file read (one at a time per file).

## Files in the browser

WEB-09 changed a few lines in each of these shared files; keep the change when upstream rewrites the code around it.

| File | Change |
|---|---|
| `packages/app-ui/src/renderer/components/app-shell/AttachmentPreview.tsx`, `components/projects/threads/ThreadApp.tsx`, `components/right-sidebar/SessionFilesSection.tsx` | thumbnails through `useFileThumbnail` (`lib/file-thumbnail.ts`): `thumbnail://` on the desktop as before, the runner's picture in the browser. An upstream `thumbnail://thumb/` address added to a shared component goes through it too (`grep -rln 'thumbnail://thumb/' packages/app-ui/src/renderer` lists only `lib/file-thumbnail.ts` and tests) |
| `packages/ui/src/components/overlay/OverlayErrorBanner.tsx`, `PreviewOverlay.tsx`, `FullscreenOverlayBase.tsx` | the error banner takes an `action` (controls under the message) |
| `packages/ui/src/components/overlay/ImagePreviewOverlay.tsx`, `PDFPreviewOverlay.tsx`, `CodePreviewOverlay.tsx`, `packages/app-ui/src/renderer/components/deliverables/DeliverablePreviewOverlay.tsx` | the load error through `useLoadErrorBanner` (`load-error.tsx`): "Too large to preview" when the web host refused the read with `code: 'file_too_large'` |
| `packages/app-ui/src/renderer/hooks/useLinkInterceptor.ts`, `App.tsx` (`FilePreviewRenderer`) | the text previews carry `tooLarge` (`fileTooLargeOf(error)`) to their overlay |
| `packages/server-core/src/transport/server.ts` | an answer larger than one message is refused with `TRANSFER_TOO_LARGE` instead of closing the connection; a `CodedError`'s flat `data` (`codedErrorData`) goes with the error, so the browser can word an export's size and limit |
| `packages/shared/src/protocol/types.ts` (`CodedError`) | an optional third argument, `data` (flat strings, numbers and booleans), read by `codedErrorData` |
| `packages/server-core/src/artifacts/export.ts`, `handlers/rpc/artifacts.ts` | a download export for a remote caller (`ctx.webContentsId === null`) is refused with `TRANSFER_TOO_LARGE` and its `{ size, limit }` when its files do not fit one answer (`maxDownloadBytes`); the desktop's exports are unchanged |
| `packages/app-ui/src/renderer/components/deliverables/DeliverablePreviewOverlay.tsx` | in the browser (no `grantHtmlPreviewFolder`), a page's own files are read through the host and put into the page (`inlinePreviewAssets`, `packages/ui/src/components/overlay/inline-preview-assets.ts`), with a note that lists what was left out (`SkippedFilesNote`); the desktop keeps its folder grant (`usePreviewAssetBase`) |
| `packages/ui/src/components/overlay/html-preview-frame.ts` | `prepareHtmlPreview` takes `inlinedAssets`: the policy allows `data:` media for a page whose files were put into it |
| `packages/app-ui/src/renderer/components/artifacts/artifact-exporters.ts` (`runArtifactExport`) | in the browser (`localFolders === false`) each file of a multi-file export is its own download, and the toast lists their names |
| `packages/server-core/src/handlers/rpc/sessions.ts` (`sessions:watchFiles`) | a second watch of the same chat by the same client keeps the watcher, and a replaced watcher is closed in a later task (`closeWatcherLater`): two Session files lists on one page replaced each other's watcher, and on Bun before 1.3.13 a watcher closed in the task that opened it could stall the chat's file list for good (`session-file-watch.test.ts`) |
| `packages/app-ui/src/renderer/artifact-web-app.tsx`, `artifact-web-view.tsx`, `artifact-web-mount.tsx` | the desktop's Open in browser page is split: `artifact-web-view.tsx` holds the view (`ArtifactWebRoot`), `artifact-web-app.tsx` only sets up i18n and renders it, and `artifact-web-mount.tsx` mounts the same view on the web host's creation tab. An upstream change to `artifact-web-app.tsx`'s view goes into `artifact-web-view.tsx` |
| `packages/app-ui/src/renderer/components/artifacts/ArtifactBrowserToolbar.tsx` | the toolbar wraps (`flex-wrap`, the name and version keep at least 15rem), so at phone width the actions go under the name instead of covering the version picker |

## The Browser panel in the browser

WEB-08 draws the runner's browser in the web app's Browser panel as RUN-14's live view. Keep these changes when upstream
rewrites the code around them; the desktop keeps its native view (`browserPageView: 'native'`).

| File (under `packages/app-ui/src/renderer/`) | Change |
|---|---|
| `components/browser/BrowserDock.tsx` | one branch around the page area: with `useBrowserPageView() === 'stream'` it renders `BrowserToolbar` and `LiveBrowserView` (`live-input.ts`, `live-stream.ts`, `live-status.ts`) and does not call `dock`/`undock`; `livePanelState` says who has the browser and whether input goes. The tab strip's close button sits beside each tab, not inside it, hidden from assistive tech and the Tab order (Delete closes the focused tab), as in `components/workbench/Workbench.tsx` |
| `components/browser/BrowserSessionBar.tsx`, `BrowserTakeoverBanner.tsx` | `memberId` names this person, so the bar tells "You have the browser" from another member's name, and Take over is offered only where RUN-14 allows it; the banner's `watchOnly` (a workspace viewer) shows the agent's request without buttons |
| `components/browser/BrowserDock.tsx` (viewer), `BrowserToolbar.tsx` | `watchOnly` (no `browser-pane:create` for the role): the chat's browser is found with `list` and the state pushes instead of created, +, Select element, Annotate, Record and GIF are left out, the address is text (`BrowserToolbar readOnly`), closing the panel hands nothing back |
| `components/terminal/TerminalPanel.tsx` (`terminal-watch.ts`, `terminal-keys.ts`) | a role without `terminal:open` reads the terminal with `getOutput` every second instead of opening it (no stdin, no Clear, Restart or End); the key handler copies and pastes on Windows and Linux and reads the clipboard only from the paste key |
| `components/browser/browser-tabs.css` | the selected tab's wrapper carries `data-selected` (the `role="tab"` element is inside it) |
| `host/types.ts`, `host/index.ts`, `host/desktop/capabilities.ts` | `browserPageView` on the capabilities, `memberId` and `featureFlags` on the host (`useBrowserPageView`, `useMemberId`, `useFeatureOn`, `featureOnNow`); the desktop answers none of the live view's methods (`CLOUD_LIVE_VIEW_METHODS`) and gives no flags, so both switches read on |
| `components/app-shell/TitleBar.tsx`, `AppShell.tsx` | `terminalSwitchedOff` and `browserSwitchedOff` (OPS-16's `cloud.terminal` and `cloud.browser_tool`): a closed panel's toggle is `aria-disabled` with `web.flags.disabled` and opens nothing; an open one still closes |
| `components/terminal/TerminalPanel.tsx` (`terminal-switch.ts`), `components/browser/BrowserDock.tsx` (switch) | while the switch is off the panel shows `cloud.terminal.switchedOff` or `cloud.browser.switchedOff` instead of an error and opens nothing; on again, the terminal opens again (started again when the switch stopped it) and the chat's browser is created again. In the web app a Browser panel left with no tab reads the flags again (`featureOnNow`, the host's `featureFlags.refresh`) and closes only while the browser is on, since the runner ends its pages before the next read |
| `components/browser/BrowserDock.tsx` (menu), `panel-menu.ts` | without the host's `showBrowserPanelMenu` (the web app) the More button opens the panel's own dropdown: Reload, Copy link, Open in a new tab (off for an address inside the workspace), no Import cookies |
| `pages/settings/BrowserSettingsPage.tsx`, `hooks/useBrowserPaneSync.ts` | the person's own Chrome (and "Use the browser installed on this machine") and cookie import show only where `chromeBrowser` and `browserCookies` are offered; the separate window's two switches and opening agent sessions in a window only with the native page view |

## Browsers, paths and shortcuts

WEB-12 changed a few lines in each of these shared files so the shared screens work in every supported browser and
follow the runner, not the browser's computer, in the web app. On the desktop each change gives the same result as
before. Keep them when upstream rewrites the code around them.

| File (under `packages/app-ui/src/renderer/`) | Change |
|---|---|
| `components/ui/textarea.tsx`, `components/app-shell/input/ComposerCard.tsx`, `components/app-shell/kanban/NewTaskComposer.tsx`, `TaskTile.tsx` | `useFieldSizingFallback` (`hooks/useFieldSizingFallback.ts`) on the box: where `field-sizing: content` works (every desktop build) it does nothing; elsewhere it sets the height from the content up to the box's max-height. An upstream text box that grows with `field-sizing` gets the hook too |
| `lib/platform.ts`, `host/index.ts` | two operating systems: the person's (`isMac`, `isWindows`, `PATH_SEP`, for keys and labels) and the host's (`hostIsWindows`, `HOST_PATH_SEP`, `getPathBasename`, for paths and commands), set by `installAppHost` from `filesPlatform`. On the desktop they are the same |
| `components/app-shell/input/WorkingDirectorySelector.tsx`, `components/ui/CompactWorkingDirectorySelector.tsx`, `components/workspace/RemoveWorkspaceDialog.tsx` | paths shown with `HOST_PATH_SEP`. An upstream path display uses it too |
| `components/hooks-panel/StarterHooksDialog.tsx` | the hook command's shell spelling from `hostIsWindows` |
| `components/app-shell/TitleBar.tsx` (`windowControlInsets`), `TopBar.tsx` | the traffic-light and caption insets only for a host with `windowControls` |
| `actions/registry.tsx`, `actions/effective-hotkey.ts`, `components/app-shell/input/action-hotkey.ts`, `pages/settings/ShortcutsPage.tsx` | an action's default key through `defaultHotkeyOf` (the host's `hotkeyDefaults`, then the action's own), so the web app can move keys the browser keeps. Read an action's key with `defaultHotkeyOf` or `effectiveHotkey`, never `actions[id].defaultHotkey` |
| `components/projects/ProjectSchedules.tsx`, `components/automations/ScheduleTaskDialog.tsx` | a new schedule's zone from `localTimeZone()` (`@nexgile/shared/utils/time-zone`): the zone's current IANA name (`Asia/Kolkata`, not the `Asia/Calcutta` Chromium and WebKit report) |

## Cloud workspaces in the desktop app

HND-05 (#470) restored upstream's routed client for the cloud workspaces the desktop opens from Nexgile Cloud. Keep
these changes when upstream changes the code around them.

| File | Change |
|---|---|
| `packages/app-ui/src/transport/routed-client.ts` | Restored from `b238e06a^:apps/electron/src/transport/routed-client.ts` (upstream's file, removed by issue #7). Its header lists every difference from upstream (the cloud target, routing by the cloud table with `NOT_OFFERED_IN_CLOUD`, the terminal following the workspace, workspace id mapping both ways, token renewal); each is marked `HND-05`. Merge upstream's changes to its `apps/electron/src/transport/routed-client.ts` into it by hand (`git diff <merge-base> upstream-tags/<version> -- apps/electron/src/transport/routed-client.ts`) and keep the differences. |
| `apps/electron/src/preload/bootstrap.ts` | The API is built on the routed client; its factory makes a `WsRpcClient` for a `CloudWorkspaceTarget` with a `tokenProvider` that asks the main process (`cloudAccount:getGatewayToken`), and offers the runner only `client:openExternal` and `client:confirmDialog`. Upstream's `RemoteServerConfig` client stays out. |
| `packages/server-core/src/transport/client.ts` | `WsRpcClient`'s `tokenProvider` option: asked before each socket opens (`openSocket`), `TOKEN_UNAVAILABLE` on failure. |
| `packages/server-core/src/handlers/rpc/workspace.ts` | `window:switchWorkspace` answers the workspace's `cloud` target (upstream answered `remoteServer`). |
| `packages/app-ui/src/renderer/host/desktop/capabilities.ts`, `host/desktop/index.ts` | The desktop's capabilities follow the window's workspace (`createDesktopCapabilities`). |
| `packages/app-ui/src/renderer/components/app-shell/TransportConnectionBanner.tsx`, `App.tsx` | The banner's cloud copy for the gateway's close codes and its Sign in button. |
| `packages/app-ui/src/renderer/components/workspace/AddWorkspaceStep_Choice.tsx`, `WorkspaceCreationScreen.tsx`, `components/app-shell/WorkspaceSwitcher.tsx`, `CompactWorkspaceSwitcher.tsx` | The "Open a cloud workspace" choice and step (`AddWorkspaceStep_OpenCloud.tsx`, this repository's own) and the Cloud badge. Upstream's "Connect to remote server" step stays out (`desktop-only-scope.test.ts`). |

## The check script

```bash
bun run upstream:check <upstream-ref> [--base <ref>] [--json]
```

`scripts/upstream-merge-check.ts` dry-runs the merge of `<upstream-ref>` into `HEAD` with `git merge-tree --write-tree` and the [Git settings](#git-settings). It writes only Git objects: the working tree, the index and every branch and tag stay as they are, so it is safe to run at any time, also with uncommitted changes (they are not part of the check; it merges the commits).

It reports:

- **Conflicts**, grouped by kind. Content conflicts are split into source folders (`apps/<name>/src` and `packages/<name>/src`, counted per folder), version fields and lock files (`package.json`, `bun.lock`) and other files; modify/delete conflicts into under a removed path, at an old path, and other.
- **Files at old paths:** every file of the merge result under an old path of the rename map, with the new path it belongs at.
- **Removed paths re-added:** every file of the merge result under a removed path.
- **Without `merge.directoryRenames=true`:** the same merge with Git's default, and how many conflicts the setting avoids. When that number is 0 for a release, the setting is no longer needed for it.

The last line is the summary, `conflicts: N, at old paths: N, removed paths re-added: N`. `--json` prints the same report as JSON (`conflicts`, `atOldPaths`, `removedPathsReAdded`, the groups and every path). `--base <ref>` uses `<ref>` as the merge base instead of the one Git computes.

| Exit code | Meaning |
|---|---|
| 0 | No conflicts, no files at old paths, no removed paths re-added |
| 1 | At least one of the three counts is not 0 |
| 2 | Usage error, Git older than 2.38 or a merge-tree without `-X`, a missing ref (the message gives the fetch command), a missing or malformed table in this file, or another Git error (Git's message is printed) |

The tests are in `scripts/__tests__/upstream-merge-check.test.ts`; they build small throwaway repositories, so they need only `git`.

## Rolling back a merge

`git revert -m 1 <merge commit>` undoes an upstream merge on `main`. Git then treats the upstream commits as already merged: merging the same or a later upstream tag again brings back only what changed after them. To take the reverted changes later, revert the revert first (`git revert <revert commit>`), then merge the newer tag.

## Merge log

| Date | Upstream release | Merge commit | Notes |
|---|---|---|---|
| 2026-11-11 | v0.15.9 (`3ce9fc12`) | `f206c9aa` | 22 files changed against its first parent |
| 2026-11-20 | v0.15.10 and v0.15.11 (`23ba701e`) | `3a2c895b` | 79 files |
| 2026-12-02 | v0.16.0 to v0.16.2 (`4ab1ab64`) | `FND-07 M2/2` (#472) | 250 files; Crafty taken as Nexgile Assist, local workspaces only |
