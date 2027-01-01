/**
 * The walk over an installation for one customer in a closed network (CTL-10, docs/cloud/single-customer.md#the-walk). It puts everything up by itself: no stack has to run, but Docker with 12 GB
 * of memory and 20 GB of disk.
 *
 *   bun infra/single-customer/walk/images.ts                                                   the images of this checkout, and the web app for installations
 *   cd apps/web && bunx playwright test --config e2e/walks/installation/playwright.config.ts
 */
import { resolve } from 'node:path'
import { defineConfig, devices } from '@playwright/test'
import { PEOPLE_PORTS } from '../../../../../infra/single-customer/walk/names.ts'
import { WALL } from '../../../../../infra/single-customer/walk/network.ts'

// the made-up Slack and the made-up GitHub are the ones of the closed network
process.env.NEXGILE_E2E_CHATS_URL = `http://${WALL}:${PEOPLE_PORTS.slack}`
process.env.NEXGILE_E2E_FAKE_GITHUB_URL = `http://${WALL}:${PEOPLE_PORTS.github}`
process.env.NEXGILE_E2E_FAKE_GITHUB_APP_KEY_FILE = `${process.env.WALK_STATE ?? resolve(import.meta.dirname, '../../../../../infra/.data/single-customer/walk')}/github/fake-github/app-key.pem`

export default defineConfig({
  testDir: import.meta.dirname,
  testMatch: '**/*.walk.ts',
  outputDir: `${import.meta.dirname}/../../test-results/installation`,
  timeout: 1_800_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: 'list',
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], actionTimeout: 120_000, viewport: { width: 1440, height: 900 } } }],
})
