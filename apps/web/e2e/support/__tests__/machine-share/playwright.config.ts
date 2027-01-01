/** Two workers for ../machine-share.test.ts. A test has four seconds here, and the timing beside it takes seven. On GitHub, Playwright
 * would read git's state too, and a slow answer of git is a line before the JSON. */
import { defineConfig } from '@playwright/test'

export default defineConfig({ testDir: '.', testMatch: '*.play.ts', workers: 2, timeout: 4_000, reporter: 'json', captureGitInfo: { commit: false, diff: false }, outputDir: process.env.MACHINE_SHARE_RESULTS! })
