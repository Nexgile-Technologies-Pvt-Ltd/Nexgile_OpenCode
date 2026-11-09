/**
 * Playwright config for the desktop app's end-to-end tests.
 *
 * The tests drive the real Electron app (built into apps/electron/dist) with
 * Playwright's Electron support. Run from the repo root:
 *
 *   bun run electron:build   # once, or after changing app code
 *   bun run test:e2e         # Linux without a display: xvfb-run -a bun run test:e2e
 *
 * See apps/electron/e2e/README.md.
 */
import { defineConfig } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const here = fileURLToPath(new URL('.', import.meta.url))
const isCI = !!process.env.CI

export default defineConfig({
  testDir: here,
  // `.e2e.ts`, not `.test.ts`/`.spec.ts`, so `bun test` never picks these up.
  testMatch: '**/*.e2e.ts',
  globalSetup: join(here, 'support', 'global-setup.ts'),
  outputDir: join(here, 'test-results'),
  // Each test launches its own app instance; one at a time keeps them independent
  // of machine load and of the app's single-instance lock.
  workers: 1,
  fullyParallel: false,
  timeout: 120_000,
  expect: { timeout: 30_000 },
  retries: isCI ? 1 : 0,
  forbidOnly: isCI,
  reporter: isCI
    ? [['list'], ['github'], ['html', { open: 'never', outputFolder: join(here, 'playwright-report') }]]
    : [['list']],
})
