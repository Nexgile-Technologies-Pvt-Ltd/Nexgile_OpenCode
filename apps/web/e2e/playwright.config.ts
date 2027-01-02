/**
 * Playwright config of the web suite against the local stack (WEB-11): the web app in Chromium,
 * Firefox and WebKit, signed in through PLT-03's development sign-in, on OPS-01's `cloud:dev`.
 *
 *   bunx playwright install --with-deps chromium firefox webkit   # once
 *   bun run test:e2e:web                                         # from the repository root
 *   bun run test:e2e:web -- --project=webkit --grep @smoke
 *
 * - `webServer` starts `bun run cloud:dev` (or reuses one already running: outside CI, or in CI with
 *   `NEXGILE_E2E_REUSE_STACK=1`, after `.github/workflows/web-e2e.yml` started it) and waits
 *   for the web app; `support/global-setup.ts` then waits for platform-api, the seeds and a healthy
 *   `cloud:status`. Stopping sends SIGTERM, so cloud:dev stops its host services.
 * - Tests isolate by organisation (the `org` fixture), so three workers in CI share one stack.
 * - Tags: `@smoke` (runs first), `@nightly` (real GitHub and a real model only), `@slow`,
 *   `@phase4` (SPC-18's journey), `@quarantine` (flaky, kept out of the required job), `@perf` (a runtime
 *   budget: CI runs these on the built app in Chromium, in the security job's built-app stack, not on the stack
 *   jobs' development server), `@speed` (what a page does and a runtime budget in one test: it runs on the stack jobs,
 *   and once more in the `@perf` step, where its budget counts: `budgetCounts` of `support/perf.ts`).
 * - Projects: `chromium`, `firefox` and `webkit` (desktop, 1280 px) run every file but `touch.e2e.ts`;
 *   `mobile-chromium` (Pixel 7 at 390 × 844) and `mobile-webkit` (iPhone 13) run `accessibility.e2e.ts` and
 *   `touch.e2e.ts` (WEB-12); `edge` (Microsoft Edge) only with `NEXGILE_E2E_EDGE=1`, in the nightly run.
 * - WEB-01's development-runner suite (`dev-runner/`) has its own config; the two never run at once
 *   (the same ports). The tests that listen with a screen reader (`by-ear/`) and the long walk (`walks/`) have their own too.
 * - Against staging (`E2E_STORAGE_STATE_DIR`, OPS-03) no stack is started.
 *
 * apps/web/e2e/README.md has the fixtures, the conventions for new journeys and the flake policy.
 */
import { defineConfig, devices } from '@playwright/test'
import { scrollBarsLog, WITH_SCROLL_BARS } from '@nexgile/ui/scroll-bars'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FIREFOX_LAUNCH_OPTIONS } from './support/firefox.ts'
import { stack } from './support/stack.ts'

const here = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(here, '../../..')
const isCI = !!process.env.CI
const staging = !!process.env.E2E_STORAGE_STATE_DIR
// CI runs the suite in steps (the @smoke tests first, then the rest): each step keeps its own
// results, report and junit file (`NEXGILE_E2E_STEP=smoke` → test-results/smoke, playwright-report/smoke)
const step = (process.env.NEXGILE_E2E_STEP ?? '').replace(/[^a-z0-9-]/gi, '')
const results = join(here, 'test-results', step)

// Loaded in the runner and again in each worker, which inherits the runner's environment: one id per
// run, so the workers share the run's cached sign-ins (support/fixtures.ts) and never reuse an older run's
process.env.NEXGILE_E2E_RUN_ID ||= randomUUID()

/** The files the phone projects run (WEB-12 step 11); touch gestures run only there. */
const MOBILE_ONLY = ['**/accessibility.e2e.ts', '**/touch.e2e.ts', '**/cowork-phone.e2e.ts']
const DESKTOP_IGNORE = ['dev-runner/**', 'by-ear/**', 'walks/**', '**/touch.e2e.ts', '**/cowork-phone.e2e.ts']

export default defineConfig({
  testDir: here,
  testMatch: '**/*.e2e.ts',
  testIgnore: ['dev-runner/**', 'by-ear/**', 'walks/**'],
  outputDir: results,
  globalSetup: join(here, 'support', 'global-setup.ts'),
  globalTeardown: join(here, 'support', 'global-teardown.ts'),
  timeout: 120_000,
  expect: { timeout: 15_000 },
  retries: isCI ? 1 : 0,
  workers: isCI ? 3 : 1,
  forbidOnly: isCI,
  reporter: [
    // In CI each failure is printed when it happens: a job that is cut off says why its tests failed, too
    ['list', { printFailuresInline: isCI }],
    ['html', { open: 'never', outputFolder: join(here, 'playwright-report', step) }],
    // includeRetries: a test that passed on its retry keeps its failed attempt (`<flakyFailure>`), which
    // scripts/flaky-summary.ts counts; the project name tells the three browsers apart
    ['junit', { outputFile: join(results, 'junit.xml'), includeRetries: true, includeProjectInTestName: true }],
    ...(isCI ? [['github'] as ['github']] : []),
  ],
  use: {
    baseURL: stack.web,
    // In CI only the second try is recorded: the recording of every test takes a fifth of the processor's time there
    trace: isCI ? 'on-first-retry' : 'retain-on-failure',
    video: isCI ? 'on-first-retry' : 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // LC_ALL: on a Linux machine without a language Chromium saves every file whose name is not plain ASCII as `download`
    { name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions: { env: { ...process.env, LC_ALL: process.env.LC_ALL || 'C.UTF-8' }, ...(scrollBarsLog() && WITH_SCROLL_BARS) } }, testIgnore: DESKTOP_IGNORE },
    // Firefox's own opener-policy handling off: Playwright's driver loses navigations with it (support/firefox.ts)
    { name: 'firefox', use: { ...devices['Desktop Firefox'], launchOptions: FIREFOX_LAUNCH_OPTIONS }, testIgnore: DESKTOP_IGNORE },
    { name: 'webkit', use: { ...devices['Desktop Safari'] }, testIgnore: DESKTOP_IGNORE },
    // WEB-12 step 11 and EVR-2: phones, for the accessibility walk, touch gestures and Cowork's screens only (Firefox has no mobile mode in
    // Playwright: its tests set 390 px with page.setViewportSize)
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } }, testMatch: MOBILE_ONLY },
    { name: 'mobile-webkit', use: { ...devices['iPhone 13'] }, testMatch: MOBILE_ONLY },
    // Microsoft Edge, in the nightly run (web-e2e-nightly.yml sets NEXGILE_E2E_EDGE=1 after `playwright install msedge`)
    ...(process.env.NEXGILE_E2E_EDGE === '1'
      ? [{ name: 'edge', use: { ...devices['Desktop Edge'], channel: 'msedge' }, testIgnore: DESKTOP_IGNORE }]
      : []),
  ],
  webServer: staging
    ? undefined
    : {
        command: 'bun run cloud:dev',
        cwd: root,
        // OPS-04's "Service status" shows only with a status page and OPS-09's "Report a problem" only with a support
        // address (help-menu.e2e.ts), and OPS-10's "Send feedback" only with a feedback address (beta.e2e.ts);
        // placeholder addresses are enough
        env: Object.fromEntries(
          Object.entries({
            ...process.env,
            NEXGILE_WEB_PUBLIC_STATUS_URL: process.env.NEXGILE_WEB_PUBLIC_STATUS_URL || 'http://127.0.0.1:5180/status-page-e2e',
            NEXGILE_WEB_PUBLIC_FEEDBACK_URL: process.env.NEXGILE_WEB_PUBLIC_FEEDBACK_URL || 'http://127.0.0.1:5180/feedback-e2e',
            NEXGILE_WEB_PUBLIC_SUPPORT_EMAIL: process.env.NEXGILE_WEB_PUBLIC_SUPPORT_EMAIL || 'support-e2e@nexgile.test',
          })
            .filter((e): e is [string, string] => typeof e[1] === 'string'),
        ),
        url: `${stack.web}/`,
        timeout: 300_000,
        // CI starts the stack in a step of its own (`cloud:dev --detach`, so its logs outlive the
        // run) and sets NEXGILE_E2E_REUSE_STACK=1; elsewhere in CI the stack must not be running yet
        reuseExistingServer: !isCI || process.env.NEXGILE_E2E_REUSE_STACK === '1',
        stdout: 'pipe',
        stderr: 'pipe',
        gracefulShutdown: { signal: 'SIGTERM', timeout: 30_000 },
      },
})
