/**
 * The walk over an installation for one customer in a closed network (CTL-10, docs/cloud/single-customer.md#the-walk). It puts everything up by itself: no stack has to run, but Docker with 12 GB
 * of memory and 20 GB of disk.
 *
 *   bun infra/single-customer/walk/images.ts                                                   the images of this checkout, and the web app for installations
 *   cd apps/web && bunx playwright test --config e2e/walks/installation/playwright.config.ts
 */
import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: import.meta.dirname,
  testMatch: '**/*.walk.ts',
  outputDir: `${import.meta.dirname}/../../test-results/installation`,
  timeout: 1_800_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: 'list',
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
})
