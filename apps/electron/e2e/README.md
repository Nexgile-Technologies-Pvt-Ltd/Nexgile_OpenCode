# Desktop end-to-end tests

These tests drive the real Nexgile Code desktop app with
[Playwright's Electron support](https://playwright.dev/docs/api/class-electron).
They run in CI on Linux, macOS and Windows (`.github/workflows/test.yml`).

## Running them

From the repo root:

```bash
bun install
bun run electron:build      # build the app the tests launch (repeat after code changes)
bun run test:e2e            # macOS, Windows, or Linux with a desktop
xvfb-run -a bun run test:e2e   # Linux without a display (CI, containers, SSH)
```

Playwright options pass straight through, for example
`bun run test:e2e chat.e2e.ts` to run one file or
`bun run test:e2e --repeat-each=3` to check for flakiness. On failure, the report includes a screenshot of each app window and the main
process log; in CI they are uploaded as the `playwright-report-<os>` artifact (one report merged from the shards, `docs/ci.md`).

## How a test runs the app

`support/fixtures.ts` gives each test:

- `profile`: a fresh temporary folder that stands in for one user. The app's
  config folder (`NEXGILE_CONFIG_DIR`), Electron's user-data folder and the home
  folder all point inside it, so a test never reads or changes your own
  Nexgile Code setup and is never blocked by a copy of the app you have open.
  It is made in the system temp folder; `test.use({ profileOutsideTemp: true })`
  makes it outside every folder the app counts as a temp folder (`/var/tmp` on
  Linux and macOS, `RUNNER_TEMP` or the user's folder on Windows), for tests of
  the "outside the connected folders" prompts: the app treats its temp folders
  as connected, so a home in one would never get them.
- `launch()`: starts the app on that profile. Close it with `app.close()` and
  call `launch()` again to test that something survives a restart.

Tests that need a model use `support/fake-llm-server.ts`, a local
OpenAI-compatible server with a fixed reply. The app is set up against it
through the normal onboarding screens (custom endpoint), so a chat goes through
the whole stack (UI, session manager, Pi agent subprocess, HTTP) without a real
provider, API key or network access. The server records each request so tests
can check what the app sent.

## Adding tests

- Name files `*.e2e.ts` in this folder. (`bun test` ignores that suffix, so unit
  and end-to-end tests never mix.)
- Find elements the way a user would: by role and accessible name
  (`getByRole('button', { name: 'Send message' })`) or visible text. Prefer
  adding an `aria-label` to the app over relying on CSS classes.
- Assert that `pageErrors` is empty at the end of a flow, so uncaught renderer
  exceptions fail the test.
- Each feature row in the gap-analysis report (sections 5 and 6) is "done" when
  an end-to-end test here covers it on all three operating systems. Name the
  test after the user-visible behavior, and mention the row id (for example
  `CW-12`) in a comment.

## Accessibility and performance budgets

`accessibility.e2e.ts` runs axe-core (`support/axe.ts`) on the main screens and
checks the core flow from the keyboard. `performance.e2e.ts` measures startup,
first reply, editor and search opening, typing latency and memory. Both use the
targets in `apps/electron/quality/budgets.json`; see `docs/quality.md`.
