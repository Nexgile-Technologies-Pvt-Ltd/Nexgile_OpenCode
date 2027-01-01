/**
 * The long walk with a strict company (LST-3): `bun run test:walk` in apps/web, while `bun run cloud:dev --web=dist` runs with workspaces
 * (docs/security/doors-and-rules.md, "The long walk"). It takes about an hour, so it is no part of the usual run.
 */
import { defineConfig } from '@playwright/test'
import usual from '../playwright.config.ts'

export default defineConfig({
  ...usual,
  testDir: import.meta.dirname,
  testIgnore: [],
  workers: 1,
  retries: 0,
  reporter: 'list',
  // a trace of an hour is larger than what it tells
  use: { ...usual.use, trace: 'off', video: 'off' },
  projects: usual.projects!.filter(({ name }) => name === 'chromium').map((project) => ({ ...project, testIgnore: [] })),
})
