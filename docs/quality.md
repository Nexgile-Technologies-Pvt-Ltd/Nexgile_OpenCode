# Accessibility and performance budgets

Nexgile Code's desktop app has accessibility targets and performance budgets
that are checked on every pull request and push to `main`, on Linux, macOS
and Windows (issue #92). The numbers are in
[`apps/electron/quality/budgets.json`](../apps/electron/quality/budgets.json).
How the CI jobs that check them run (shards, caches, reports, required checks)
is in [`docs/ci.md`](ci.md).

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
passes. Set `NEXGILE_PERF_REPORT=<file>` to also write the measurements to a
file.

## Changing a budget

1. Find out why the number moved. Run `bun run perf:bundle` or
   `bun run test:e2e performance.e2e.ts` on `main` and on your branch, and
   compare them.
2. Prefer fixing the cause. For example, move a large dependency behind
   `React.lazy` or a dynamic `import()`, or add a `lazyOnly` marker so it
   can't come back.
3. If the growth is intended, raise the number in `budgets.json` in the same
   pull request and say why in its description.
