/**
 * Playwright config of the web app's development-runner suite (WEB-01's smoke test, WEB-02's host
 * methods): the shared app in Chromium, on the internal headless server (`bun run server:dev`)
 * through the web app's development server (`bun run --cwd apps/web dev`, which proxies
 * `/__dev/runner` to it).
 *
 *   npx playwright install chromium       # once
 *   bun run test:e2e:web:dev-runner       # from the repo root
 *
 * Both servers start fresh for each run (`reuseExistingServer: false`): the headless server with
 * its own throwaway config folder and a random token (`NEXGILE_E2E_DEV_TOKEN`, which the tests
 * read) and its health endpoint on 9101. It cannot run while `bun run cloud:dev` is up: the same
 * ports 9100, 9101 and 5180. WEB-11 adds the Firefox and WebKit projects.
 *
 * Both also get one copy of the artifact kit as the desktop ships it (`NEXGILE_ARTIFACT_KIT_DIR`,
 * staged once by apps/web/frames/kit-stage.ts with the app modules built from the installed
 * packages): the headless server builds app creations against it, and the frames origin
 * (`http://127.0.0.1:5181`, started by the web app's `dev`) serves it (WEB-13).
 */
import { defineConfig, devices } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(here, '../../../..')
const isCI = !!process.env.CI

// This file loads in the runner and again in each worker, which inherits the runner's
// environment: the folder and token are made once, in the runner.
process.env.NEXGILE_E2E_DEV_TOKEN ||= randomBytes(24).toString('hex')
process.env.NEXGILE_E2E_DEV_CONFIG_DIR ||= mkdtempSync(join(tmpdir(), 'nexgile-web-dev-runner-'))
if (!process.env.NEXGILE_E2E_KIT_DIR) {
  const kit = join(mkdtempSync(join(tmpdir(), 'nexgile-web-dev-kit-')), 'kit')
  execFileSync('bun', ['run', join(root, 'apps', 'web', 'frames', 'kit-stage.ts'), kit], { cwd: root, stdio: 'inherit' })
  process.env.NEXGILE_E2E_KIT_DIR = kit
}

const WEB_ORIGIN = 'http://localhost:5180'

export default defineConfig({
  testDir: here,
  // `.e2e.ts`, so `bun test` never picks these up
  testMatch: '**/*.e2e.ts',
  outputDir: join(here, 'test-results'),
  // One headless server for the suite: one test at a time
  workers: 1,
  fullyParallel: false,
  timeout: 120_000,
  expect: { timeout: 30_000 },
  retries: isCI ? 1 : 0,
  forbidOnly: isCI,
  reporter: isCI
    ? [['list'], ['github'], ['html', { open: 'never', outputFolder: join(here, 'playwright-report') }]]
    : [['list']],
  use: {
    baseURL: WEB_ORIGIN,
    viewport: { width: 1280, height: 800 },
  },
  // WEB-01's smoke test runs first, on the fresh server (it onboards and makes the workspace); the
  // other files (WEB-02's host-methods.e2e.ts) then use that workspace. A file run on its own
  // (`--grep host-methods`) onboards by itself.
  projects: [
    { name: 'chromium', testMatch: 'smoke.e2e.ts', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'chromium-app', testIgnore: 'smoke.e2e.ts', dependencies: ['chromium'], use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
  ],
  webServer: [
    {
      command: 'bun run server:dev',
      cwd: root,
      env: {
        NEXGILE_CONFIG_DIR: process.env.NEXGILE_E2E_DEV_CONFIG_DIR,
        NEXGILE_SERVER_TOKEN: process.env.NEXGILE_E2E_DEV_TOKEN,
        NEXGILE_HEALTH_PORT: '9101',
        NEXGILE_ARTIFACT_KIT_DIR: process.env.NEXGILE_E2E_KIT_DIR,
      },
      url: 'http://127.0.0.1:9101/health',
      // The script first builds the Pi agent server
      timeout: 180_000,
      reuseExistingServer: false,
      // Its debug log is long and prints the token: only its errors are shown
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      command: 'bun run --cwd apps/web dev',
      cwd: root,
      env: { NEXGILE_ARTIFACT_KIT_DIR: process.env.NEXGILE_E2E_KIT_DIR },
      url: `${WEB_ORIGIN}/`,
      timeout: 120_000,
      reuseExistingServer: false,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
})
