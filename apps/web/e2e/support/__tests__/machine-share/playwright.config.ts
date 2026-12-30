/** Two workers for ../machine-share.test.ts. A test has four seconds here, and the timing beside it takes seven. */
import { defineConfig } from '@playwright/test'

export default defineConfig({ testDir: '.', testMatch: '*.play.ts', workers: 2, timeout: 4_000, reporter: 'json', outputDir: process.env.MACHINE_SHARE_RESULTS! })
