# Accessibility and performance budgets

Nexgile Code's desktop app has accessibility targets and performance budgets
that are checked on every pull request and push to `main`, on Linux, macOS
and Windows (issue #92), size budgets for the installers people download and
the app they install, checked in every release build (DSK-10), and a trend
report that shows every number against its budget and against `main` in each
run's summary (DSK-10). The numbers are in
[`apps/electron/quality/budgets.json`](../apps/electron/quality/budgets.json).
How the CI jobs that check them run (shards, caches, reports, required checks)
is in [`docs/ci.md`](ci.md). The web app's targets and budgets (WEB-12) are in
[Web app](#web-app) below, with their numbers in
[`apps/web/quality/budgets.json`](../apps/web/quality/budgets.json).

## Accessibility targets

**Target: WCAG 2.2 level AA** for the desktop app.

| Check | How | Where |
|---|---|---|
| No serious or critical violation of WCAG 2.0, 2.1 and 2.2 A/AA rules on the main screens | [axe-core](https://github.com/dequelabs/axe-core) inside the running app | `apps/electron/e2e/accessibility.e2e.ts` |
| The core flow works from the keyboard alone | Playwright keyboard input | same file |

Screens scanned:

- onboarding (welcome, API configuration, done)
- the new-session view and a chat with a reply
- the search palette (Cmd/Ctrl+K)
- the command palette (Cmd/Ctrl+Shift+P)
- the session context menu
- the code editor with a file open, and Quick Open (Cmd/Ctrl+P)
- the Run and Debug view beside the editor
- the Problems view beside the editor, listing a language server's error
- every page of Settings

Keyboard flow checked:

- Cmd/Ctrl+N starts a chat with the composer focused, and Enter sends.
- The composer has an accessible name, and Tab moves on to a named control.
- The search palette opens on its input, moves with the arrow keys and closes with Escape.
- Settings opens with Cmd/Ctrl+,, Tab stays inside the dialog, and Escape closes it.
- Cmd/Ctrl+E opens and closes the code editor.

Conventions that keep the scans clean:

- **List rows and tabs hold no other interactive content.** A list option or a
  tab must not contain buttons, so the session row's "…" button, the search
  result's menu button and the editor tab's close button are mouse shortcuts:
  they are `tabIndex={-1}` and `aria-hidden`. Their actions are reachable from
  the keyboard another way: the context-menu key on a row, Alt+Enter in the
  search palette, and Delete on an editor tab.
- **Popover triggers must be buttons.** A Radix trigger with `asChild` puts
  `aria-expanded` on its child, which is only allowed on interactive roles. If
  the child is only a positioning anchor, mark it `aria-hidden` or use
  `PopoverAnchor`.
- **Every input has an accessible name.** The composer uses its placeholder.

Automated scans catch roughly a third to a half of WCAG issues. Contrast in
custom themes, screen-reader wording and focus order still need manual checks
when a screen changes a lot.

## Performance budgets

### Bundle (checked after the build, Linux runner)

`bun run perf:bundle` (`scripts/check-bundle-budgets.ts`) checks:

| Budget | Value |
|---|---|
| Renderer code loaded before first paint (module script and modulepreloads) | 9,800 KB, 2,800 KB gzipped |
| Renderer CSS loaded before first paint | 300 KB |
| Main process bundle (`main.cjs`) | 52,000 KB |
| Preload (`bootstrap-preload.cjs`) | 700 KB |
| The code editor (Monaco) is not in startup code | 0 files |

`bun run perf:bundle --json` prints the same checks as JSON. Each check has an
`id`, its budget's name in `budgets.json` (`rendererInitialCssKb`, ...) or
`lazyOnly:<marker>`, which the trend report matches between runs.

Measured on `main` (Linux, 1 Jan 2027): renderer JS 7,937 KB (81%), gzipped
2,310 KB (83%), renderer CSS 296 KB (**99%**), main process 50,690 KB (**97%**),
preload 519 KB (74%). The CSS and the main process are above 90%, so every run's
report warns about them until they are reduced or their budget is raised with a
reason (see "Changing a budget"). `packages/app-ui/src/renderer/index.css` names
the files whose classes are in it, and with `@source not` the parts that no
window of the desktop app shows. The playground, a page for developers, has a
stylesheet of its own (`playground/playground.css`).

### Runtime (`apps/electron/e2e/performance.e2e.ts`, all three OSes)

| Budget | Value | Measured in a Linux container (Nov 2026) |
|---|---|---|
| Cold start (fresh profile) to the onboarding screen | 10 s | ~3.5 s |
| Warm start (set-up profile) to a ready composer | 10 s | ~3.8 s |
| Send to first reply (fake local model) | 6 s | ~1.7 s |
| Open the code editor the first time (loads Monaco) | 3 s | ~0.6 s |
| Open the search palette | 1 s | ~0.1 s |
| Keystroke to paint in the composer (95th percentile) | 50 ms | ~16 ms |
| Resident memory of all app processes after a chat and the editor | 1,400 MB | ~850 MB |

Runtime budgets are set at roughly 2-3x the measured values, because CI
runners are slower and noisier than a developer machine. They are meant to
catch regressions such as a large module moving into startup, a blocking call
on launch, or typing that re-renders the whole transcript. They are not
targets to aim for.

The test attaches its measurements as `performance.json` to the Playwright
report and prints them in the log, so you can follow the trend even when it
passes. Set `NEXGILE_PERF_REPORT=<file>` to also write the same JSON
(`platform`, `metrics`, the `budgets` that applied and which of them were
`overridden`) to a file; CI does, for the trend report. The file is written
before the budgets are checked, so a run over budget still has its numbers.

### Per-OS runtime numbers

Medians of three runs of `performance.e2e.ts` per OS in CI, started by hand
with **e2e-files** `performance.e2e.ts`. Linux (29 Nov 2026):
[46275527534](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/46275527534), [46282027692](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/46282027692) and
[46285194814](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/46285194814). The first ran on a commit that differed from
the other two only in the `installer` numbers of `budgets.json`, which
`performance.e2e.ts` does not read.
Windows (1 Dec 2026), three green runs on one commit (the tree of `main` at
c6972c9a): [46589326749](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/46589326749),
[46593884151](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/46593884151) and
[46602552725](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/46602552725). The percentages are of the
common budget; an override (below) is named in the cell.

| Number | Budget | Linux (`ubuntu-latest`) | Windows (`windows-latest`) | macOS (`macos-latest`) |
|---|---:|---|---|---|
| Cold start to onboarding | 10,000 ms | 4,191 ms (42%; 3,525 to 5,206) | 7,040 ms (70%; 6,835 to 8,948), override 18,000 ms | pending DSK-12 |
| Warm start to composer | 10,000 ms | 2,996 ms (30%; 2,948 to 3,819) | 3,461 ms (35%; 3,400 to 3,534) | pending DSK-12 |
| Send to first reply | 6,000 ms | 1,815 ms (30%; 1,675 to 1,997) | 2,572 ms (43%; 2,477 to 2,717) | pending DSK-12 |
| Open the code editor | 3,000 ms | 434 ms (14%; 412 to 558) | 472 ms (16%; 413 to 495) | pending DSK-12 |
| Open the search palette | 1,000 ms | 90 ms (9%; 85 to 269) | 260 ms (26%; 236 to 291) | pending DSK-12 |
| Keystroke to paint (p95) | 50 ms | 12 ms (24%; 12 to 15) | 14 ms (28%; 11 to 14) | pending DSK-12 |
| Memory of all app processes | 1,400 MB | 994 MB (71%; 988 to 995) | 842 MB (60.1%; 793 to 849), override 1,700 MB | pending DSK-12 |

- **Windows:** on 29 Nov the test failed in all three runs (the Session
  details overlay covered Send, reported on DSK-06, #456). With DSK-06's
  Windows fixes and c6972c9a (the editor's title row is checked by Close
  editor, which stays when a narrow window folds Open file into the row's
  ⋯ menu) it passes. Two medians are above 60% of the common budget, so
  `runtime.byPlatform.win32` sets them at about 2 to 3 times the median, with
  the reason in its `"$reason"` key: cold start to onboarding 18,000 ms
  (7,040 ms median, 2.6 times; Windows starts Electron and its first window
  more slowly than Linux on the shared runners, 6,835 to 8,948 ms here against
  3,525 to 5,206 ms), and memory 1,700 MB (842 MB median, 2.0 times; just over
  60%, and below Linux's own 994 MB, so this one follows the rule rather than
  a Windows problem). The run's log marks both `(byPlatform.win32)`.
- **macOS:** the test fails in all three runs at `electron.launch` (90 s
  timeout; no window), like every other e2e test there (reported on DSK-12,
  #417).
- **Linux memory** is at 71% of its budget. The common budgets were set from
  Linux measurements (issue #92), so this is not a difference between systems
  and gets no `byPlatform` override; the trend report shows it on every run.
  Changing it is a budget change like any other (see "Changing a budget").
- Once DSK-12 makes the test pass on macOS, measure it the same way and add a
  `darwin` override where the rule below asks for one.

To measure them, start **Actions > Tests > Run workflow** three times on the
same commit with **e2e-files** set to `performance.e2e.ts` (only that file
runs, in one shard per OS), and read the numbers from each run's
`perf-report` summary or the e2e log (`Runtime budgets on <os>:`).

`runtime.byPlatform.<platform>` (`darwin`, `win32`, `linux`) in `budgets.json`
can replace some of the common numbers on one OS. Since the common numbers
come from Linux, overrides are for macOS and Windows. Add one only when
that OS's median, from three green runs of `performance.e2e.ts` on the same
commit, is above 60% of the common budget, set it at about 2 to 3 times the
median like the other budgets, and write the reason in a `"$reason"` key next
to it and in this section. `performance.e2e.ts` marks an overridden budget
`(byPlatform.<os>)` in its log. An override for a measurement that has no
common budget, or that is not a positive number, fails the test
(`apps/electron/e2e/support/runtime-budgets.ts`).

### Installed app start (`apps/electron/e2e/installed-package.e2e.ts`, Linux packages)

The installed-package test measures the installed app's cold start (a fresh
profile, up to its first window) and attaches it as `packaged-start.json`;
with `NEXGILE_PACKAGED_START_REPORT=<file>` it also writes it to a file. Each
cell of `.github/workflows/linux-packages.yml` (the Release workflow and the
weekly run) shows it in its summary with `scripts/perf-report.ts`. It has no
budget until three releases have numbers.

## Installer and installed-size budgets

`scripts/check-installer-budgets.ts` runs in every build job of
`.github/workflows/release.yml`, right after the signature check, so dry runs
check it too:

```bash
bun run scripts/build.ts --platform=linux --arch=x64
bun run scripts/check-installer-budgets.ts --platform=linux --arch=x64
```

It sizes each installer in `apps/electron/release/` and the unpacked app that
the installer installs (`mac-arm64/` or `mac/` `Nexgile Code.app`,
`win-unpacked/` or `win-arm64-unpacked/`, `linux-unpacked/` or
`linux-arm64-unpacked/`), prints a table (also in the job summary) and exits 1
when a size is over its budget. The first error line names the file, its size
and its budget. A size exactly at its budget passes. It warns, without
failing, for a size above 90% of its budget, for an installer in the folder
that has no budget, and for a budgeted installer of this platform and
architecture that was not built.

The budgets are in `budgets.json` `installer`, keyed like the required builds of
a release (`requiredBuildsFor` in `scripts/release/matrix.ts`) and the release
manifest: `<platform>-<arch>` for the main installer (`.dmg`, `.exe`,
`.AppImage`) and `<platform>-<arch>-<format>` for the others (`darwin-arm64-zip`, `linux-x64-deb`, ...). Each has `maxDownloadMb`
(the file) and `maxInstalledMb` (the unpacked app). MB here is MiB (1,048,576
bytes).

The budgets are the sizes measured in the Release dry run
[46274085563](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/46274085563)
(29 Nov 2026, unsigned builds) plus 10%, rounded up to a whole MiB. The
installed size is the same for every format of one build, since they all
install the same unpacked app. `maxInstalledMb` has 215 MiB more than that since the code graph engine ships with the
app (22 December 2026: 195 MiB of files, most of it the grammars of 38 languages, plus 10%;
[code-graph.md](cloud/code-graph.md)). It adds about 14 MiB to a download, which stays within the budgets:

| Key | Installer | Download (MiB) | `maxDownloadMb` | Installed (MiB) | `maxInstalledMb` |
|---|---|---:|---:|---:|---:|
| `darwin-arm64` | `Nexgile-Code-arm64.dmg` | 372.1 | 410 | 1,022.4 | 1,340 |
| `darwin-arm64-zip` | `Nexgile-Code-arm64.zip` | 359.8 | 396 | 1,022.4 | 1,340 |
| `darwin-x64` | `Nexgile-Code-x64.dmg` | 388.8 | 428 | 1,056.7 | 1,378 |
| `darwin-x64-zip` | `Nexgile-Code-x64.zip` | 376.3 | 414 | 1,056.7 | 1,378 |
| `win32-x64` | `Nexgile-Code-x64.exe` | 338.8 | 373 | 1,326.5 | 1,675 |
| `win32-arm64` | `Nexgile-Code-arm64.exe` | 334.7 | 369 | 1,279.6 | 1,623 |
| `linux-x64` | `Nexgile-Code-x64.AppImage` | 390.7 | 430 | 1,131.3 | 1,460 |
| `linux-x64-deb` | `Nexgile-Code-x64.deb` | 326.9 | 360 | 1,131.3 | 1,460 |
| `linux-x64-rpm` | `Nexgile-Code-x64.rpm` | 281.2 | 310 | 1,131.3 | 1,460 |
| `linux-x64-pacman` | `Nexgile-Code-x64.pacman` | 393.4 | 433 | 1,131.3 | 1,460 |
| `linux-arm64` | `Nexgile-Code-arm64.AppImage` | 389.2 | 429 | 1,118.0 | 1,445 |
| `linux-arm64-deb` | `Nexgile-Code-arm64.deb` | 307.9 | 339 | 1,118.0 | 1,445 |
| `linux-arm64-rpm` | `Nexgile-Code-arm64.rpm` | 266.6 | 294 | 1,118.0 | 1,445 |
| `linux-arm64-pacman` | `Nexgile-Code-arm64.pacman` | 390.2 | 430 | 1,118.0 | 1,445 |

Since a budget of the measured size plus 10% leaves the file at 91% of it, every
Release build job shows the 90% warning for its files from the start (the dry
run [46277438621](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/46277438621)
passed every build job with those warnings). The warning says that less than
10% headroom is left; it never fails a build.

Signing adds only kilobytes to a file (the signature and, on macOS, the stapled
notarization ticket), so signed release builds fit the same budgets. Raise a
budget as described under "Changing a budget" below, with the new measured size
and the reason in the commit.

## Trend report

The `perf-report` job of `.github/workflows/test.yml` (one per OS, after the
e2e shards) writes one table to the run's summary: every bundle number (Linux
only, since the bundle is the same on every OS) and every runtime number, with
its value, budget, % used and change from `main`
(`scripts/perf-report.ts`). It uploads its files as `perf-<os>` (14 days), and
the next run compares with them.

- **Baseline.** The newest `main` run that uploaded `perf-<os>`
  (`scripts/ci/perf-baseline.ts`, read with `actions: read` only). The job
  uploads that artifact only when its report succeeded, so the baseline is the
  newest `main` run whose numbers were measured and reported, even if another
  job of that run failed (on today's `main` the whole workflow is not yet
  green: DSK-06, DSK-12 and DSK-13 fix the remaining failures). Numbers are
  compared within the same job only: a local `perf:bundle` and a scratch
  checkout give slightly different sizes.
- **No baseline.** When no `main` run has the artifact yet, it expired, or the
  download fails or takes over 5 minutes, the table still has value, budget
  and % used, the change column says "no baseline from main", a notice says
  why, and the job passes. A number only this run has shows as "added (not in
  main)", one only `main` has as "removed".
- **90% warning.** A number above 90% of its budget gets a `::warning::`
  annotation, and one over its budget another. The report never fails a run
  on a budget: `perf:bundle` and `performance.e2e.ts` do. It fails only when a
  file of this run is missing or cannot be read, and names the file; the
  numbers it does have are still in the table. A shard that runs out of time
  still uploads what it measured: the bundle and `performance.e2e.ts` are
  measured before the other tests (shard 1; docs/ci.md).
- No pull-request comment is written (it would need a token with write
  access); open the run's summary.

Locally:

```bash
bun run electron:build
bun run perf:bundle --json > bundle.json
bun run scripts/perf-report.ts --current bundle.json [--current performance.json] [--baseline-dir <main's files>]
```

## Web app

The web app (`apps/web`, the shell and the shared app on a cloud workspace)
has the same accessibility target as the desktop app, checked in Chromium,
Firefox and WebKit at 1280 px and on two phones at 390 px, and budgets of its
own for its bundle and its speed (WEB-12, #482). Which browsers it supports is
in [`docs/cloud/supported-browsers.md`](cloud/supported-browsers.md), with the
manual checks run before each release.

### Accessibility targets

**Target: WCAG 2.2 level AA**, with the desktop's axe tags and failing impacts
(`accessibility` in `apps/electron/quality/budgets.json`, the one source).

| Check | How | Where |
|---|---|---|
| No serious or critical violation on every screen below | axe-core, put into the page by Playwright (the app's policy blocks `eval`) | `apps/web/e2e/accessibility.e2e.ts` |
| No raw `web.…`, `cloud.…` or `specs.…` key shown on those screens | the same scan reads `document.body.innerText` | same file (`support/axe-report.ts`) |
| The journey works from the keyboard alone, with no pointer event | Playwright keyboard input; pointer, mouse and touch events counted | `apps/web/e2e/keyboard.e2e.ts` |
| No bar that stays in the window lies over what the keyboard is on (2.4.11): the page moves it clear by itself (`packages/ui/src/lib/focus-clear.ts`) | Tab and Shift+Tab through a page, `expectNoBarOver` | `packages/ui/src/lib/__tests__/focus-clear.browser.test.ts`, `apps/web/e2e/studio/members-use.e2e.ts`, `judged-rules.e2e.ts` |
| Why something was not done is in the window after the press, also where it stands below a long form: the page brings a box with `role="alert"` into sight by itself (`packages/ui/src/lib/answer-in-sight.ts`), and once more when the keyboard goes back to the button, as after a new sign-in | a press on a button at the lower edge of the window, in a page of its own and with every button of the Console that changes something | `packages/ui/src/lib/__tests__/answer-in-sight.browser.test.ts`, `apps/agent-console/e2e/buttons.e2e.ts` |
| What came out of a press is in the window too: of a try, a test or a comparison, whose result can stand below the button. Such a place has `data-press-result`: `<Said isResult>` in the Console, `<SaidHere isResult>` in Studio. It also holds for whoever presses a slow button again. A dialog that the press opens begins at its top, whatever a list in it says by then. Nothing moves for whoever has gone on to write in a field, nor away from the button: a sentence far above a long list leaves the person where they are | what stands in the window before and after the press, with every button of the Console that changes something; in the web app with `NEXGILE_E2E_SEEN_AFTER` and the tests of Studio | `packages/ui/src/lib/__tests__/answer-in-sight.browser.test.ts`, `apps/agent-console/e2e/buttons.e2e.ts`, `apps/web/e2e/support/seen-after.ts` |
| A field that is refused gets the keyboard, also when only the service knows it, such as for a name that is taken: the first one on the page that is marked as wrong after the press (`aria-invalid`), with its words in the window and above a bar that stays (`packages/ui/src/lib/refused-field.ts`). Who pressed Enter in that field hears the words again. Nothing moves for whoever has gone on, or where the page leads somewhere itself. A form needs nothing for it but the mark and the id of the words in `aria-describedby`, which ends in `-error`, `-problem` or `-fault` | a page of its own in the three engines; forms of Specs with keys only, and on a telephone | `packages/ui/src/lib/__tests__/refused-field.browser.test.ts`, `apps/web/e2e/specs/specs-refused-field.e2e.ts` |
| A day or a time that is typed half, or that does not exist, is never saved as "no date": the browser hands on an empty text for a 31 February, for a day without its year and for a day without its time. A form with one is not sent, and the field says what it needs (`packages/ui/src/lib/half-dates.ts`). The same holds for a year that has not four digits. A field that is emptied on purpose is empty. What is saved without a form asks `saysHalfDate` first, and so does a button that saves beside the one of the form, such as "Save and next". While the sentence stands, what the form says of an empty day does not. A day that narrows a list as soon as it is chosen (`packages/ui/src/components/DayFilter.tsx`) waits until it is whole: no year 2, 20 or 202 on the way, and not everything for a moment | typed part by part with the keys, in the three engines (WebKit with what Safari says of such a field); a release, a phase, the table and the page of a work item; "Freeze now" of a release, "Save and next" of a demand, an older version by hand; the history of a project and the graph of a knowledge base while a day is typed; a test over the sources refuses a new field without a form, and a button beside the form, that does not ask | `packages/ui/src/lib/__tests__/half-dates.browser.test.ts`, `apps/web/e2e/specs/specs-half-dates.e2e.ts`, `packages/ui/src/components/__tests__/day-filter.browser.test.ts`, `apps/agent-console/e2e/whole-graph.e2e.ts`, `scripts/__tests__/half-dates.test.ts` |
| Every address of Cowork at 360 and 390 px: nothing past the edge of the window, everything that is pressed at least 40 px high and wide; a question answered, a step refused and allowed, a thread stopped, its changes looked at and merged with the thumb (EVR-2) | `support/phone.ts` in a touch browser | `apps/web/e2e/cowork-phone.e2e.ts` (phones only) |
| Code has a contrast of 4.5:1 or more in an answer, in the preview of a file, in a difference and in a creation, in light and in dark (#2413) | axe in the default theme; every other theme measured on the same parts in Chromium | `apps/web/e2e/code-colors.e2e.ts`, `packages/ui/src/components/code-viewer/__tests__/code-contrast.browser.test.ts` |
| A long press on a chat row opens its menu, targets at least 24 × 24 px | pointer events with `pointerType: 'touch'` | `apps/web/e2e/touch.e2e.ts` (phones only) |
| No sideways scroll at 320 to 1280 px, headings whole at 200% text | layout measured in the page | `apps/web/e2e/responsive.e2e.ts` |
| What became of a press is read out once, after the place where the focus is, and the focus is somewhere | the sentences that the page gives to a screen reader ([how](agents/code-editor.md#what-a-person-hears-who-does-not-see-the-page)) | `apps/web/e2e/heard.e2e.ts`, `apps/web/e2e/studio/heard.e2e.ts` |
| A person hears it | by hand, with the screen reader Orca in a container: `bun run test:by-ear` in `apps/web` | `apps/web/e2e/by-ear` |

Projects (`apps/web/e2e/playwright.config.ts`): `chromium`, `firefox` and
`webkit` at 1280 px; `mobile-chromium` (Pixel 7 at 390 × 844) and
`mobile-webkit` (iPhone 13), which run only the accessibility, touch and Cowork-on-a-phone files;
`edge` (Microsoft Edge) only in the nightly run (`NEXGILE_E2E_EDGE=1`). Firefox
has no mobile mode in Playwright: its narrow checks set 390 px with
`page.setViewportSize`.

Screens scanned, each a line of the attached `accessibility-report.txt`:

- signed out: sign-in, sign-up, an invitation (signed out and as the invited
  person), welcome, new organisation, and the unsupported-browser page (its
  details open too);
- the shell: every account tab, the inbox empty and with items, the
  notification menu open, the Agents home with no workspace, the not-found page,
  and `/unsubscribe` from an email's link, before and after confirming;
- every organisation settings page, the Secrets page's add dialog (with a
  message) and replace dialog (asking first), and a workspace's Secrets tab;
- the Agents and a workspace: New workspace with the installation's
  repositories, the start-up view at the trust step, the project page, a new
  chat and a chat with a reply, the search and command palettes, the project
  chat with a thread card, the thread pane, Review changes, every Settings page
  the web shows and an AI connection's form, a creation in a tab of its own,
  the Agents home with the workspace, its delete dialog, and the waking overlay.

Keyboard journey (the three desktop browsers): the first Tab reaches "Skip to
main content", shown while focused, and Enter moves into `main`; New workspace
with Tab, type-ahead, Space and Enter, then the trust step; New Chat with
Alt+N (the web's key: Ctrl+N belongs to the browser), Enter sends and the reply
arrives; Tab walks the message box's controls one by one (the permission mode, the
model) and Shift+Tab goes back; the search palette (Ctrl/Cmd+K, arrows) and Settings (Ctrl/Cmd+,) keep
Tab inside and close with Escape; an invalid form sends the focus to its first
invalid field.

Conventions for web pages, on top of the desktop's above:

- **A sentence about a press stands in `role="status"`.** The page gets it read out (`src/shell/voice.ts`). With `data-press-result` it is brought into the window as well. `aria-live` is only for what comes
  sentence by sentence.
- **A button of `page-parts.tsx` keeps the focus when its press locks it.** A page that has something better gives the focus to that.
- **The second click of a double click presses only what the first one pressed.** Many people double click everything.
  `packages/ui/src/lib/second-click.ts` drops a second click where another button has come or moved to that place since the first (Undo goes,
  **New item** moves up), and where the same button has other words by then (**Close the note** turns into **Open it again**), in the whole web
  app and the whole Console. Enter that is held down stops there too. What a button does when it is pressed twice itself (**Save**) stays the button's affair: it locks, or the second press finds it done.
- **A press means what stood there a third of a second ago.** When a line comes into a list by itself, a colleague takes one away, or a button
  turns into another one in that moment, `packages/ui/src/lib/moved-under.ts` drops the press of a mouse, a finger or the keyboard. It is off where
  `navigator.webdriver` says that a program presses, as in our browser tests; the tests for it take that away.
- **A press whose button goes away while it is held counts.** Whoever goes from a field straight to **Save** leaves the field, which then says what is
  wrong with it, and its words push the button from under the mouse. The browser then counts the press for whatever lies around the button, and nothing
  happens. `packages/ui/src/lib/press-that-moved.ts` gives it to the button, where the pointer stood still, in the web app, the Console and the desktop app.
- **A shortcut asks for the letter of a key with `latinOf(event)`** (`packages/ui/src/lib/letter-key.ts`), never with `event.key === 'j'`, which nobody
  with a Russian or Greek keyboard can press. `letter-key.test.ts` finds a bare comparison in the web app, the Console and Cowork.
- **Whoever opens an entry and goes Back stands where they stood**: as far down, with the keyboard at the link that was pressed. A list that grows
  with **Load more** or **Show all** therefore keeps how much it had. In the web app `useKeptMost` (so many are shown), `useMoreAgain` (so many parts
  were asked for), `useKeptLength` (a list that reads itself again as long as it is), and `useKeptOpen`, `useKeptLine`, `useKeptLines` and `useKeptTurned`
  (what is unfolded) of `apps/web/src/shell/kept-place.ts` do it, below a page that calls `useKeptPlaces`; a list with `usePagedList` has it already, and a
  part of the page that scrolls by itself, also to the side, such as a board, gets a name of its own in `data-keeps-place`. In the
  Console `useOpened` (`src/state/use-opened.ts`) instead of `useState`, for what somebody looks for in a list and ticks there too. A `<details>` is
  open again without more.
- **The first files of a page may get lost**: a laptop changes the network, or a proxy restarts, while a page begins. A few lines in the document
  itself (`firstFiles()` of `@nexgile/ui/first-files`, a plugin of each Vite config) then load the page again once its address answers, with longer and
  longer waits, and say what is wrong from the third time on. A style sheet alone is asked for without that. The Runtime lets these lines in by their
  sum, as the web app's policy does; any other script in a document stays refused. What is lost later is for the next point.
- **So may the files of a part that is loaded later**, and then Chrome (153 does, 159 does not) and Safari answer every further `import()` that needs
  the file with the loss, until the page is loaded again. So nothing runs before all its files are there: `lateFiles()` of `@nexgile/ui/late-files`, a
  plugin of each Vite config, puts `packages/ui/src/lib/fetched-first.ts` around every `import()` of a build. It asks once more for what was lost, and a
  part that did not come all the same comes the next time in every browser. The code needs nothing for it: `fetchCode`, `lazyPart` and `OpenPage` ask
  again and say what is missing, and a button that loads a library asks again when it is pressed again. Chromium is newer on some machines than on
  GitHub: `NEXGILE_BROWSER_AT` of `late-files.browser.test.ts` takes one that runs elsewhere.
- **A laptop that is shut over night is opened with the same page**, some seconds before its network. On a Mac and on Linux `performance.now()` and the
  timers stand still while it sleeps, so what was read in the evening is "a second old" the next morning. Whatever asks how long ago something was, or
  waits longer than a minute or so, therefore uses `@nexgile/ui/steady-clock`: `steadyNow()` goes on in a sleep, `afterMs(ms, run)` is a `setTimeout` that is
  due then too, and `onWake(run)` is for what is dead after one, such as a stream. For two presses or a picture that moves, `performance.now()` stays
  right. An age in words (`formatRelative`, `serverNow()`) in a part that nothing else draws again needs `useDrawnEachMinute()` of `apps/web/src/shell/use-now.ts`.
- **A part of a page that could not be read because nobody answered reads itself again as soon as somebody does**, without a press. `useLoaded`, `useAnswer`
  and `useReadAgain` do it in the web app, and a part that reads in a way of its own calls `useAsksAgain(error, again)` of
  `apps/web/src/shell/asks-again.ts`. A refusal is not asked again, and nothing that changes something ever is.
- **A field that changes what somebody types**, such as into capitals, waits until an input method is done: `afterComposing()` of
  `@nexgile/ui/after-composing`. A comma that means a point is read as one, and stays in the field as it was typed.
- **Ctrl+Z brings a person's own words back after a press that wrote over them.** A browser forgets what was typed in a field as soon as the page writes
  there. `packages/ui/src/lib/take-back.ts` remembers it for every field of the web app, the Console and the desktop app; a form needs nothing for it. A
  field of several lines for a secret says so with `data-is-secret`, or its text would come back after it was sent.
- **No fixed waits.** `scanAccessibility` waits for the page's finite
  animations to end (`document.getAnimations()`), not for a time.
- **A modal surface is scanned on its own.** An open menu or popover makes the
  rest of the page inert, so the scan names it (`{ include: '[data-notification-menu]' }`).
- **No literal UI text** under `apps/web/src`: the `no-literal-ui-text` lint
  rule flags JSX text and literal `aria-label`, `title`, `placeholder`, `alt`
  and `label` values. Dates, numbers and money come from `apps/web/src/format.ts`.
- **Text fields are 16 px below 768 px** and on a telephone on its side, in the
  Console wherever a finger works, so phones do not zoom into them, and every
  target is at least 24 × 24 px.
- **The keyboard on the screen of a telephone takes half of it, and the field,
  the last words above it and the button that sends stay in sight.** Android makes
  the window lower. An iPhone lays its keyboard over the window and only
  `visualViewport` says so: `packages/ui/src/lib/above-keyboard.ts` then puts
  `data-above-keyboard` on the root, with `--seen`, `--seen-top` and
  `--seen-below`. Whatever stands at a place of the window takes its room from
  them (`apps/web/src/above-keyboard.css`, `apps/agent-console/src/ui/habits.css`),
  and a dialog counts in `var(--seen, 100dvh)`. What must go out of the way asks
  for `data-keyboard`. In a browser test `withKeyboardOver(context)`,
  `layKeyboard(page, height)` and `behindKeyboard(page)` of
  `@nexgile/ui/phone-keyboard` lay one over the page and write in each field of
  what is open; `specs-phone-windows.e2e.ts` asks every window of Specs.
- **What the keyboard does by itself fits the field.** A field for a code, a
  path, a key or an address says `spellCheck={false}`: then a phone begins it with
  no capital letter and corrects nothing (`as-typed.ts`). A box where Enter sends
  says `enterKeyHint`. `as-typed.test.ts` and `enter-key.test.ts` in
  `apps/web/src/__tests__` find a field without them, in the Console too.
- **A thumb that pulls a page down does not load it again while words stand in a
  field** (`pulled-down.ts`), and a reason that somebody wrote in a dialog of the
  Console is there again when they open it from the same button.
- **A box that scrolls sideways keeps the push at its edge to itself**
  (`overscroll-behavior-x: contain`), because two fingers on the trackpad of a Mac
  would go to the page before (`sideways.test.ts`).
- **Nothing is lost with wider spaces** between lines, letters and words (WCAG
  1.4.12), **or in a contrast theme of the system**: `every-page.e2e.ts` of
  Studio and `every-part.e2e.ts` of the Console ask each page both, at 1280 and
  320 px. Every other test can ask too (`apps/web/e2e/README.md`).
- **Nothing is lost in a low window**: an office laptop that draws everything at
  125 % leaves some 1,093 × 500 px for a page, a telephone on its side 844 × 390.
  The same two tests, `specs-every-page.e2e.ts` for Specs and `every-page.e2e.ts` of
  the web app for Cowork, the account and the settings, ask each page whether each
  button and field can be reached and whether what stays in its place leaves room
  (`packages/ui/src/lib/low-window.ts`), and every other test can run in such a window
  (`apps/web/e2e/README.md`). A
  window with a long text begins with its first sentence, also when its field
  stands below it. A list that a field or a filter opens itself takes
  `useListRoom(list, isOpen, active)` of `@nexgile/ui/use-list-room`: near the lower
  edge it opens upwards, it is never higher than its room, and the choice at which
  the arrow keys are stays in sight, for which the browser does nothing where the
  focus stays in the field (`scripts/__tests__/choice-in-sight.test.ts`).
- **A page that somebody leaves gives back what it took.** The app is open all day, and
  an editor that is not ended, a listener on the window, a timer or a live connection
  that nobody takes away would stay with each visit. The same two tests open and leave
  each page inside of the app again and again, and Chromium counts elements,
  listeners, timers and connections after it has cleaned up
  (`apps/web/e2e/support/given-back.ts`).
- **The browser's own search (Ctrl+F) finds what a list has.** It finds only what is
  drawn. A list that draws the rows in view, or the next ones when somebody comes near
  its end, draws all of them as soon as the keys of the search are pressed: `useWhole()`
  of `apps/web/src/printing.ts` (on paper too), elsewhere `usePageSearch()` of
  `@nexgile/ui/page-search`. A list with "Show more" counts its lines with
  `useMoreLines(20)` of the same file, or with `useKeptMost` in the web app
  (`scripts/__tests__/page-search.test.ts`). The element of a
  row stays the same while the page scrolls to it, or the mark of the browser goes away.
- **The pages take the letters of the computer, and its scroll bars.** Most of our
  machines have Inter; a customer has Segoe UI, Roboto or DejaVu Sans, which is a
  sixth wider where it is bold. And Playwright starts Chromium without scroll bars,
  which take 10 to 15 pixels of each box that scrolls on Windows. A test can have both
  ([scroll bars](../apps/web/e2e/README.md#scroll-bars-that-take-room),
  [letters](../apps/web/e2e/README.md#the-letters-of-another-computer)). Segoe UI has no
  weight 500, so on Windows `font-medium` means its semibold
  (`packages/ui/src/lib/medium-weight.ts`), and a style sheet writes
  `var(--font-weight-medium, 500)`.
- **What has no words can be seen** (WCAG 1.4.11, 3 to 1): the edge of a field, a
  box to tick, a switch, the sign on a button, a bar, a dot and the line of the
  focus. axe looks only at words, so the same two tests ask each page, and
  `specs-every-page.e2e.ts` each page of Specs, in light and in dark
  (`packages/ui/src/lib/pale-parts.ts`). In the theme's colours a bar or a dot is
  `bg-accent`, `bg-info-mark`, `bg-success-mark` or `bg-destructive-mark`. The colours come out of
  `packages/shared/src/config/theme-roles.ts`, which holds them for every theme, on
  every surface and on a card in the tint of a status. The entry on which one
  stands in a menu or in a list to choose from has a line at its beginning
  (`packages/ui/src/styles/base.css`): a ring of its own hides that line, so it may
  only be there under the mouse.
- **What is chosen can be told from what is not**, also without seeing colours
  well: a tab, a filter, a view and the page one is on (`aria-selected`,
  `aria-pressed`, `aria-checked`, `aria-current` on a button or a link) have a line
  under them from the same file. A pale ground and words in another colour are not
  enough. An element that shows it in a way of its own, such as a drawn circle, says
  `inset-shadow-none`. A row or a card that is open says `chosen-row`, or has
  `border-accent` as its edge. `palePartsOf(page, { chosen: true })` compares each
  with one beside it; `specs-every-page.e2e.ts` asks it on every page of Specs.
- **A line takes the colour of the focus** (`border-accent`, `ring-accent`,
  `outline-accent`, `var(--focus-ring)`), never the one of a filled button
  (`--accent-solid`), which is under 3 to 1 on a dark page in six of the themes.
  `scripts/__tests__/color-classes.test.ts` is red for a new one.

Screen readers, real phones, the shortcut table, text spacing outside Studio and
the Console, and contrast in custom themes are checked by hand before each
release (the checklist in `docs/cloud/supported-browsers.md`).

### Bundle budgets (`bun run perf:bundle:web`)

`bun run web:build` writes `apps/web/dist/bundle-report.json` (WEB-01);
`scripts/check-web-bundle-budgets.ts` reads it against `bundle` in
`apps/web/quality/budgets.json` and prints a table (`--json` for a machine).
The Web end-to-end workflow runs both before its browser tests, so a pull
request over a budget fails with the table.

| Budget | Value | Measured (28 Dec 2026) |
|---|---|---|
| Shell initial JavaScript, gzip (without the locale chunk) | 250 KB | ~241 KB (1 Jan) |
| Locale chunk the shell loads at start (the shell's English strings), gzip, on its own line | 160 KB | ~147 KB (1 Jan) |
| Shell initial CSS | 300 KB | ~294 KB (1 Jan) |
| Workspace page: the shell plus the lazy `@/AppRoot` group and the app's locale chunk, gzip | 2,800 KB | ~2,600 KB (1 Jan) |
| Four pages of the company map, what each brings beside the shell, gzip: Entries, Drafts, Quality, Sources | 125, 210, 225 and 170 KB | 103, 178, 194 and 141 KB (1 Jan) |
| An open entry of the company map, without what comes later, gzip | 330 KB | 295 KB (2 Jan) |
| What a number, a thing and a match need beside it, each with what it shares with the entry, gzip | 240, 210 and 280 KB | 213, 182 and 247 KB (2 Jan) |

The list of the map's entries comes first. What an open entry needs follows as soon
as the browser has nothing else to do, or with the entry for whoever is faster
(`apps/web/src/company-map/entry-code.ts`, `lateCode` of `shell/late-code.ts`):
what every entry needs (`open-entry.ts`), what only its kind needs, and what only
some entries need: the words for a change that waits, which know all that a package
can hold, and those for a problem. An entry is shown when all that it needs is
there, so nobody decides about a change that the page does not say yet. The form of
a change (`write/ChangeForm.tsx`) and the entry as a file come when somebody opens
them. Before January 2027 all of it came with every entry, which was 687 KB. A part
that every open entry shows is exported from `open-entry.ts`. What only some need
has a line in `entry-code.ts`. Whoever comes with a link to an entry waits for none of it: what the page asks the server first is asked before its code is
there (`company-map/entries-ahead.ts`), and `company-map/route-parts.ts`, which the
build fills, says which schemas that takes. A page that only names an entry takes
its name, kind, owner and source from `studio/ontology/entry-name.ts`: an import
of `entry-words.ts` brings all of the rest along, and the budget says so.

The Babel plugins that keep the state of a page when a file is saved are for the
development server. In a build they made every file count as one that does
something when it is loaded, so the shell loaded 7 KB that nobody uses there;
`build/guards.ts` stops a build that has them.

The shell's JavaScript holds the definitions of the few API routes it calls
before a page shows (`apps/web/src/shell/api-routes.ts`). The client loads the
rest of the route table, with the schemas of their answers, at the first call
that needs one (`createClient` of `@nexgile/platform-client`). A module that the
entry imports statically must not import `ROUTES` or `createPlatformClient`:
`shell/__tests__/api-routes.test.ts` fails then, and when the shell calls a route
that is not in its part.

Making the schemas of all 2,700 routes takes the browser a third of a second. So
an area can say where its routes are (`ROUTES_OF` and `addRouteParts` of
`apps/web/src/shell/platform.ts`), and the client loads the file of schemas that
has the route it calls. For Specs and for Studio the build writes that list from
the schema files (`apps/web/build/route-parts.ts`): a new route needs nothing. A
route of another area that one of their pages calls stands there too, by the
beginning of its name; `build/__tests__/route-parts.test.ts` names each that is
missing, since one such call loads the whole table. Every other page finds its
routes in one list of all of them (`apps/web/src/shell/route-parts.ts`, 15 KB on
the wire), which comes at the first call that no area has, and together with the
pages of Settings. On 1 January 2027 that took half a second off the home, the
account and each page of Settings (of 1.07 s for a list of 100 rows 0.40 s are
left). No file of the app but `shell/all-routes.ts` may import the whole table.
What a file of schemas imports comes with it, so take a limit or a list of names
from a small file and not from that of another area: `specs-menu.ts` holds what
the menu of a project asks for, apart from the hundred files behind the home, and
`specs-agent-questions.ts` what Studio's assistant has in common with that of
Specs. The list of all ready connections has 800 KB. A page that wants to know
about one of them takes `factsFor` or `loadApp` of `@nexgile/agent-connectors/late`.

The code of a page of Specs is asked for as the app starts, together with that of
the area (`startSpecsCode` of `apps/web/src/shell/routes.tsx`). Where it is stands
in `apps/web/src/specs/page-code.ts`, which the area draws its pages from too.
The schemas that every page loads are one file, `schemas-shell`
(`apps/web/build/schema-chunk.ts`). The first budget counts the files without the
lists of what is fetched with a page; those lists are bytes too, so a page with
hundreds of files of its own is better asked for from a file of its area.

Each part of a page asks for its own answer, and one that comes late would push down what
stands below it: the button that somebody is about to press would be somewhere else. In
Studio, in Specs, in the Console and on every page of the company map, what comes together with a part that
waits and stands below it is therefore not seen yet, for two seconds at the most and until the person does something
(`packages/ui/src/lib/from-above.ts`). `LoadingRows` and `LoadingStatus` say that they wait.
A part that shows with a switch has nothing in its place before the switches have come: give
that place `data-answer-waits` while `useFlagOffByDefault` says `wait`, and the same while nobody knows yet
whether a line or a card comes there. What works for minutes, such as the reading of a file, is no answer
that comes late: give its line `data-answer-waits={undefined}`. `studio/jumps.e2e.ts`, `specs/specs-jumps.e2e.ts`,
`company-map-jumps.e2e.ts` and the Console's `jumps.e2e.ts` open pages whose answers come in another order, and Chromium measures
that nothing moves. [What jumps](../apps/web/e2e/README.md#what-jumps) tells it for any other page.

What opens over or beside a page with a press (the connections of a project, a work
item beside its list, a box of the design map, the form for an AI provider) can be as
much code as the page itself. Such a part comes with
`partCode` and `useOnDemand` (`apps/web/src/specs/components/on-demand.tsx`), and
`useFetchedAhead` fetches it a moment after the page, so that the press does not wait. `specs/__tests__/first-load.test.ts` names
these parts and shows the import that brings one of them to a page. A single helper is
enough for that: it belongs in a small file, not in that of the part.

`packages/shared/src/i18n/locales/en.json` holds the desktop's, the shared
app's and the web's strings: about 27,400 of them and 452 KB gzip on
23 Dec 2026, more than half of it the Specs pages' `specs.*`. The web
build splits it in six (WEB-12, `apps/web/build/locale-split.ts`):

- `locale-en-<hash>.js`, loaded at start: every key that a module of the
  shell names. The shell is what the entry reaches, by static or lazy imports,
  before the Specs area (`apps/web/src/specs/routes.tsx`), the Studio area
  (`apps/web/src/studio/routes.tsx`), the pages of Cowork that not everybody opens (Security, the wikis of repositories, the pull requests), the settings and
  the account, and the shared app's mount modules. A key counts as named when a
  string in the code equals it, or starts it in a template or a concatenation;
  then every key under that prefix goes in.
  A list that the whole app loads with the client and that only areas show, such
  as what a token may do, does not count here (`LISTS_OF_AREAS`): its texts come
  with each area that reaches it.
- `locale-en-specs-<hash>.js`, the other keys the Specs area names. It loads
  together with the area's page (`apps/web/src/shell/routes.tsx`).
- `locale-en-studio-<hash>.js`, the same for the Studio area. The build fails
  when a module or a text of Studio is in what the app loads at its start
  (`studioAtStart` in `apps/web/build/guards.ts`).
- `locale-en-cowork-<hash>.js`, the same for those pages of Cowork
  (`COWORK_BOUNDARIES`; they are loaded with `withCoworkStrings`).
- `locale-en-map-<hash>.js`, the same for the company map (`MAP_BOUNDARIES`;
  loaded with `withMapStrings`). Its texts begin with `companyMap.`.
- `locale-en-settings-<hash>.js`, the same for the settings of an organisation
  and the account (`SETTINGS_BOUNDARIES`; loaded with `withSettingsStrings`). A
  new page among the settings is named in that list.
- `locale-en-app-<hash>.js`, the rest, and what the shared app has in common
  with the areas. The workspace page loads it before it mounts the shared
  app (`apps/web/src/app-strings.ts`).

A page outside an area that imports one of its modules puts that
module's strings in the first chunk: import the smallest module that does. A
page made of the Specs area's parts that stands at another address (a guest's
pages, Knowledge and Automations in the organisation's settings) loads the
area's strings itself: load it with `withSpecsStrings` of
`apps/web/src/app-strings.ts` and name it in `SPECS_BOUNDARIES` of
`locale-split.ts`. `build/__tests__/locale-split.test.ts` fails when one of the
two is missing.

The styles of the documents' editor are not in the shell's CSS either. They come
with the Specs area and a guest's pages, and stand right behind the shell's
whatever was opened before (`apps/web/src/specs/editor/editor-styles.ts`).
The rules for paper are a stylesheet for `print` alone, those for a contrast
theme of the system one for `(forced-colors: active)`, and how an open list to
choose from and a notice look are two of their own (`shell/select-list.css`,
`notifications/notices.css`): the browser loads them behind the first page
(`apps/web/src/seldom-styles.ts`).

Tailwind writes every colour with `color-mix()` behind an `@supports` of its
own. The page asks for a browser that has it, so the build takes these
conditions away (`apps/web/build/color-mix.ts`): 17 KB less, and with them
the plain colour for other browsers that stands before each: 8 KB. The step of the
sizes (`p-3`, `gap-2`) is written out in each rule instead of
`calc(var(--spacing) * 3)`, because `tokens.css` names it in `@theme inline`:
another 17 KB less. `--spacing` itself is in no built stylesheet; write
`p-3` or `--spacing(3)` in a stylesheet, not `var(--spacing)`. The variant
`rtl:` asks for the attribute `dir="rtl"` alone (`tokens.css`): 2 KB less.

A key the shell asks for and does not have loads the other strings too, shows
once they arrive, and is logged as an error, which fails the end-to-end
tests' console guard. The development server does not split: it serves all
of `en.json`.

The desktop app has no page of Specs, Studio or the web shell. Its build leaves
out the keys of those three that no module of its windows names
(`apps/electron/vite/desktop-strings.ts`, with `ownerOfKey` of
`packages/shared/src/i18n/prefixes.ts`): on 30 Dec 2026 they were 4.2 of the
file's 5.1 MB. A module that begins to name one of them brings it back.

### Runtime budgets (`apps/web/e2e/performance.e2e.ts`, Chromium)

| Budget | Value |
|---|---|
| Sign-in page, navigation start to the Continue button on screen | 3,000 ms |
| A running workspace's page, navigation start to a project chat box that takes text | 10,000 ms (the desktop's warm start to a ready composer) |
| Keystroke to paint in a chat composer, 95th percentile | 50 ms |

Each page time is the median of three loads after one warm-up load (CI runs
the stack's development server, whose first load compiles modules). The test
attaches `performance.json` and logs each number.

### How crowded a screen is (`apps/web/e2e/specs/specs-screen-measures.e2e.ts`, Chromium)

Screens fill up one small button at a time, and nobody notices. So one test opens every page of a full project of Specs at
1440×900, 1280×800 and 390×844 and measures it (UIK-5, #1870):

| What | Target of a rebuilt page |
|---|---|
| Where the content starts, from the top of the window: the first line of a document, of a list, of a form | 160 px, or what the row of the page names: 172 px for the texts of a spec, 189 px for the list of requirements |
| Buttons, links and fields above that line, the app's header included, the project's side menu not | 15 (20 with the agent's panel open, which has five of its own) |
| Parts wider than the window | none |
| Presses from the project's home to one of its 22 places, at 1440×900; reached since 28 December 2026 with the side menu (SHL-1) | 1 to the daily ones and Settings, 2 to every other |
| In a list, at 1440×900: rows that stand whole in the window, and controls in it | knowledge 12 rows and 32 controls, skills 11 rows and 38 controls, work items 29 controls |

A page is held to its target once it is rebuilt (plan #1848). Until then the test holds it to the numbers it had on
28 December 2026: it may become better, not worse. A failure names every control it counted.

**The numbers stand in the table `PAGES` of the test, a row for each page, and only the task that rebuilds a page changes its
row.** That task adds `reached` to the row, with what the new page keeps, and from then on the page is held to
the target. Nobody raises a number to make the test green: what is too much goes into the page's menu,
or away.

The numbers were set again once, on 31 December 2026. Specs had got a calmer look with more room around its lists and
larger rows, and the owner of the product chose to keep it. Since then most pages begin 6 pixels further down than the plan
asked for, and Knowledge and Skills show 12 and 11 rows where the targets were 20 and 18.

Where `specs.full_depth` is on, each page may have one control more: the search that finds everything stands in the header (EAS-5), and the
trees of the documents have none any more. The pages that the plan "Specs in full depth" (#2219) made new say their own numbers in `depth` of their
row: the features, whose list has a line above it with what is there and what is open (EAS-1), and the text of a spec, which says how complete it is.

The functions are in `apps/web/e2e/specs/support/measure.ts`, for the test of a single screen too: `firstTextLine`,
`controlsAbove`, `overflow`, `pressesTo`, `rowsShown`, and `openStill`, which opens a page and waits until every answer is
there. A message in the corner is closed before a page is measured; a notice that is part of the page is counted. The run
prints a line for each page and size, and writes them with the names of the controls to
`apps/web/e2e/test-results/screen-measures.json`. To measure only the page you work on, name it:
`NEXGILE_MEASURE_PAGES='spec, feature' bun run test:e2e:web -- specs-screen-measures.e2e.ts --project=chromium`. The project is `bigProject()` (`specs/support/big-project.ts`), which every
browser test can use.

The numbers of 28 December 2026, as "start of the content, controls above it":

| Page | 1440×900 | 1280×800 | 390×844 |
|---|---|---|---|
| Specs | 546 px, 24 | 546 px, 24 | 940 px, 17 |
| Work items | 409 px, 36 | 449 px, 36 | 847 px, 29 |
| Knowledge | 737 px, 26 | 737 px, 26 | 1099 px, 19 |
| Tests | 478 px, 34 | 478 px, 34 | 995 px, 27 |
| Feedback | 444 px, 28 | 444 px, 28 | 731 px, 18 |
| Product | 347 px, 24 | 347 px, 23 | 594 px, 14 |
| Features | 472 px, 32 | 472 px, 31 | 759 px, 22 |
| Design | 364 px, 24 | 416 px, 23 | 709 px, 14 |
| Skills | 423 px, 25 | 423 px, 24 | 662 px, 15 |
| Ask the agent | 368 px, 20 | 368 px, 20 | 690 px, 11 |
| Automations | 326 px, 21 | 378 px, 21 | 517 px, 11 |
| Security | 451 px, 22 | 451 px, 22 | 621 px, 12 |
| Open points | 543 px, 35 | 561 px, 35 | 994 px, 28 |
| Question sets | 359 px, 23 | 359 px, 23 | 613 px, 12 |
| Topics | 515 px, 23 | 515 px, 23 | 729 px, 13 |
| Sources to check | 489 px, 21 | 489 px, 21 | 625 px, 11 |
| Demands | 439 px, 24 | 439 px, 24 | 632 px, 14 |
| Scope | 664 px, 25 | 664 px, 25 | 870 px, 18 |
| Releases | 355 px, 22 | 355 px, 22 | 548 px, 12 |
| Changes | 439 px, 28 | 439 px, 28 | 690 px, 18 |
| History | 441 px, 27 | 441 px, 27 | 711 px, 17 |
| Settings | 342 px, 21 | 342 px, 21 | 528 px, 11 |
| Spec | 728 px, 75 | 743 px, 74 | 1135 px, 45 |
| Spec beside the agent | 825 px, 69 | 880 px, 57 | not measured |
| Design of a spec | 615 px, 63 | 630 px, 62 | 956 px, 38 |
| Tasks of a spec | 615 px, 65 | 630 px, 64 | 956 px, 37 |
| Feature | 538 px, 67 | 570 px, 67 | 818 px, 36 |
| Design document | 397 px, 37 | 444 px, 37 | 668 px, 23 |
| Product document | 514 px, 48 | 512 px, 47 | 800 px, 28 |
| Knowledge file | 251 px, 9 | 251 px, 9 | 233 px, 6 |
| Board | 398 px, 35 | 398 px, 35 | 836 px, 28 |
| Work item | 788 px, 41 | 788 px, 40 | 1610 px, 34 |
| Criteria of a work item | 858 px, 44 | 858 px, 43 | 1698 px, 35 |
| Test case | 692 px, 30 | 692 px, 29 | 1001 px, 23 |
| Test run | 652 px, 41 | 652 px, 40 | 1112 px, 31 |
| Themes | 443 px, 26 | 443 px, 26 | 588 px, 16 |
| Theme | 991 px, 38 | 1009 px, 37 | 1409 px, 25 |
| Feedback item | 353 px, 24 | 353 px, 23 | 496 px, 14 |
| Automation | 593 px, 26 | 611 px, 25 | 788 px, 16 |
| Run of an automation | 287 px, 22 | 317 px, 21 | 502 px, 12 |

At 1440×900 one press led from the project's home to work items, knowledge, tests, feedback, product and features, and two to the other 15 places. In the
window stood 11 work items with 140 controls, no knowledge file with 31 controls, and 4 skills with 42 controls.

## Changing a budget

1. Find out why the number moved. Run `bun run perf:bundle` or
   `bun run test:e2e performance.e2e.ts` on `main` and on your branch, and
   compare them. For the web app: `bun run web:build && bun run perf:bundle:web`,
   or `bun run test:e2e:web -- performance.e2e.ts --project=chromium`; its
   numbers are in `apps/web/quality/budgets.json`.
2. Prefer fixing the cause. For example, move a large dependency behind
   `React.lazy` or a dynamic `import()`, or add a `lazyOnly` marker so it
   can't come back.
3. If the growth is intended, raise the number in `budgets.json` in the same
   pull request and say why in its description. The trend report then shows
   the new budget next to the old number in that run's summary.
4. For an installer, run `scripts/check-installer-budgets.ts` after
   `scripts/build.ts`, or read the table in the release dry run's build job.
   Signing (DSK-04) can make a file a little larger: if a signed release
   candidate is over its budget, raise that budget in the signing change and
   say so.
5. For one OS's runtime number, prefer a `runtime.byPlatform.<os>` override
   (see "Per-OS runtime numbers") to raising the common budget for all three.
