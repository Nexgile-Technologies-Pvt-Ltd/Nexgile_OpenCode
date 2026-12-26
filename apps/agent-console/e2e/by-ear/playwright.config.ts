/** The browser tests that listen with a screen reader. `scripts/by-ear.ts` starts them, with the browsers in a container in which Orca runs. */
import { defineConfig } from '@playwright/test'
import usual from '../playwright.config.ts'

export default defineConfig({
  ...usual,
  testDir: import.meta.dirname,
  testIgnore: [],
  // Orca reads the window that has the focus, so there is one at a time
  workers: 1,
  retries: 0,
  timeout: 90_000,
  reporter: 'list',
  use: { ...usual.use, trace: 'off', headless: false, connectOptions: { wsEndpoint: process.env.BY_EAR_BROWSERS!, exposeNetwork: '<loopback>' } },
  projects: usual.projects!
    // Orca runs on Linux, and WebKit has no tree for it there
    .filter(({ name }) => name !== 'webkit')
    .map((project) => (project.name === 'chromium' ? { ...project, use: { ...project.use, launchOptions: { args: ['--force-renderer-accessibility'] } } } : project)),
})
