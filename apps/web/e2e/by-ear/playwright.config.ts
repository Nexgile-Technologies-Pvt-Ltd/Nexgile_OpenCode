/**
 * The tests that listen to Studio with a real screen reader: `bun run test:by-ear --project=firefox` (or chromium) in apps/web, while
 * `bun run cloud:dev` runs. The browsers and Orca are in the container of the Console's tests (apps/agent-console/scripts/by-ear.ts).
 */
import { defineConfig } from '@playwright/test'
import usual from '../playwright.config.ts'

export default defineConfig({
  ...usual,
  testDir: import.meta.dirname,
  testIgnore: [],
  // Orca reads the window that has the focus, so there is one at a time
  workers: 1,
  retries: 0,
  timeout: 240_000,
  reporter: 'list',
  use: { ...usual.use, trace: 'off', video: 'off', headless: false, connectOptions: { wsEndpoint: process.env.BY_EAR_BROWSERS!, exposeNetwork: '<loopback>' } },
  projects: usual.projects!
    // Orca runs on Linux, and WebKit has no tree for it there
    .filter(({ name }) => name === 'chromium' || name === 'firefox')
    // Only `args`, not the environment that the usual tests start Chromium with: what a browser starts with goes to the container in a header, and
    // a whole environment is too long for one (431). The language of the container is set there
    .map((project) => ({ ...project, testIgnore: [], ...(project.name === 'chromium' && { use: { ...project.use, launchOptions: { args: ['--force-renderer-accessibility'] } } }) })),
})
