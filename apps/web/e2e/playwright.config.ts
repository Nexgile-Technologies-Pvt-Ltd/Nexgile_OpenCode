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
 * - Tests isolate by organisation (the `org` fixture), so two workers in CI share one stack.
 * - Tags: `@smoke` (runs first), `@nightly` (real GitHub and a real model only), `@slow`,
 *   `@phase4` (SPC-18's journey), `@quarantine` (flaky, kept out of the required job).
 * - WEB-01's development-runner suite (`dev-runner/`) has its own config; the two never run at once
 *   (the same ports).
 * - Against staging (`E2E_STORAGE_STATE_DIR`, OPS-03) no stack is started.
 *
 * apps/web/e2e/README.md has the fixtures, the conventions for new journeys and the flake policy.
 */
import { defineConfig, devices } from '@playwright/test'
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

export default defineConfig({
  testDir: here,
  testMatch: '**/*.e2e.ts',
  testIgnore: ['dev-runner/**'],
  outputDir: results,
  globalSetup: join(here, 'support', 'global-setup.ts'),
  globalTeardown: join(here, 'support', 'global-teardown.ts'),
  timeout: 120_000,
  expect: { timeout: 15_000 },
  retries: isCI ? 1 : 0,
  workers: isCI ? 2 : 1,
  forbidOnly: isCI,
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: join(here, 'playwright-report', step) }],
    // includeRetries: a test that passed on its retry keeps its failed attempt (`<flakyFailure>`), which
    // scripts/flaky-summary.ts counts; the project name tells the three browsers apart
    ['junit', { outputFile: join(results, 'junit.xml'), includeRetries: true, includeProjectInTestName: true }],
    ...(isCI ? [['github'] as ['github']] : []),
  ],
  use: {
    baseURL: stack.web,
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    // Firefox's own opener-policy handling off: Playwright's driver loses navigations with it (support/firefox.ts)
    { name: 'firefox', use: { ...devices['Desktop Firefox'], launchOptions: FIREFOX_LAUNCH_OPTIONS } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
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
