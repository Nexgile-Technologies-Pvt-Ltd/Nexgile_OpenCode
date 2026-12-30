/** Two workers for ../machine-share.test.ts. A test has a second and a half here, and the timing beside it takes four. */
import { defineConfig } from '@playwright/test'

export default defineConfig({ testDir: '.', testMatch: '*.play.ts', workers: 2, timeout: 1_500, reporter: 'json', outputDir: process.env.MACHINE_SHARE_RESULTS! })
