/**
 * The Console in real browsers, served by the real Runtime (CNS-1, docs/agents/console.md):
 *
 *   cd apps/agent-console && bun run build && bun run test:e2e --project=chromium
 *
 * It needs `TEST_DATABASE_URL`, an admin URL of a PostgreSQL on this machine. Each worker has a Runtime and a database of its own
 * (e2e/support/bench.ts), so a test may stop it. Playwright runs on Node; the Runtime runs on Bun beside it.
 */
import { defineConfig, devices } from '@playwright/test'
import { scrollBarsLog, WITH_SCROLL_BARS } from '@nexgile/ui/scroll-bars'

const isCI = !!process.env.CI
const OLDER = process.env.NEXGILE_E2E_CHROMIUM
const launchOptions = { ...(OLDER && { executablePath: OLDER, args: ['--headless=new'] }), ...(scrollBarsLog() && WITH_SCROLL_BARS) }

export default defineConfig({
  testDir: import.meta.dirname,
  testMatch: '**/*.e2e.ts',
  // these have browsers of their own, with a screen reader (scripts/by-ear.ts)
  testIgnore: 'by-ear/**',
  outputDir: 'test-results',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  retries: isCI ? 1 : 0,
  // So many failures have one reason, such as a Runtime that does not start: the machine is free at once, and not after an hour of the same words
  maxFailures: isCI ? 40 : 0,
  workers: 2,
  fullyParallel: true,
  forbidOnly: isCI,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }], ...(isCI ? [['github'] as ['github']] : [])],
  // the tests say each time as at UTC, also on a machine that is set to another time zone; the tests of time zones have their own
  use: { trace: 'retain-on-failure', locale: 'en-GB', timezoneId: 'UTC' },
  projects: [
    // `NEXGILE_E2E_CHROMIUM=<path>`: the program of an older Chromium (docs/agents/console.md#browsers)
    { name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions } },
    // Firefox's handling of the opener policy off: Playwright's driver loses navigations with it (apps/web/e2e/support/firefox.ts)
    { name: 'firefox', use: { ...devices['Desktop Firefox'], launchOptions: { firefoxUserPrefs: { 'browser.tabs.remote.useCrossOriginOpenerPolicy': false } } } },
    // WebKit loses a navigation now and then when the opener policy takes the tab to a new group (https://bugs.webkit.org/show_bug.cgi?id=327297), and has no
    // switch for it that Playwright's pages follow. Of 925 pages of the Console 4 never came, although the Runtime had answered at once; without the header 0 of 777 of a
    // plain page. So a test may try once more here, and Playwright calls it flaky then
    { name: 'webkit', use: devices['Desktop Safari'], retries: 1 },
  ],
})
