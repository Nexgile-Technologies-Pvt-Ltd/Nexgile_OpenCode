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
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const here = fileURLToPath(new URL('.', import.meta.url))
const isCI = !!process.env.CI

// Windows: with a user name over eight letters the temp folder is a short name (C:\Users\ADMINI~1\…),
// while git and Node name folders by their real path. The tests' folders (and the app's temp folder)
// use the real one, as a user's own folders are. This file loads in the runner and in each worker.
if (process.platform === 'win32') {
  try {
    const real = realpathSync.native(tmpdir())
    process.env.TEMP = real
    process.env.TMP = real
  } catch {
    // Keep the temp folder as it is
  }
}

export default defineConfig({
  testDir: here,
  // `.e2e.ts`, not `.test.ts`/`.spec.ts`, so `bun test` never picks these up.
  testMatch: '**/*.e2e.ts',
  // CI runs performance.e2e.ts on its own first, in shard 1 of each OS (.github/workflows/test.yml,
  // "Measure runtime performance"), so a shard that runs out of time still has the numbers; the
  // sharded run then leaves it out.
  testIgnore: process.env.NEXGILE_E2E_SKIP_PERFORMANCE ? ['**/performance.e2e.ts'] : [],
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
  // CI runs the suite in shards (`--shard=i/n`, .github/workflows/test.yml): each shard writes a blob
  // report and the merge-reports job turns an OS's blobs into one HTML report (docs/ci.md).
  reporter: isCI
    ? [['list'], ['github'], ['blob', { outputDir: join(here, 'blob-report') }]]
    : [['list']],
})
