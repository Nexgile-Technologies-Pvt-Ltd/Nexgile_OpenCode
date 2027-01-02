/**
 * The long walks: `bun run test:walk <file>` in apps/web, while `bun run cloud:dev` runs with workspaces. Each takes long, so none is a part of the usual run.
 * - `strict-company` (LST-3): with `--web=dist`, about an hour (docs/security/doors-and-rules.md, "The long walk").
 * - `outside-to-merge` (LST-1), `real-model` (the same with a real one), `machine-day` (LST-2) and `first-day` (LST-6): docs/cloud/walks.md.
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
