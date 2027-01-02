/**
 * Preloaded before every `bun test` file (see bunfig.toml `[test].preload`).
 *
 * Points the app's config directory at a fresh temporary folder for the whole
 * run. Without this, the suite reads and writes the developer's real
 * `~/.nexgile-opencode` (config.json, backups, workspaces, logs), and tests that resolve
 * LLM connections pass or fail depending on what that person has configured.
 *
 * It must run before anything imports `packages/shared/src/config/paths.ts`,
 * which reads NEXGILE_CONFIG_DIR once at load time. Tests that need their own folder still pass NEXGILE_CONFIG_DIR to
 * the subprocess they spawn.
 */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { keepBunChildPipes } from '../packages/browser-host/src/bun-child-pipes.ts'
import { keepAppBuildWorkers } from '../packages/server-core/src/artifacts/app-build-keep.ts'
import { tellEndsAfterStarts } from './test-children.ts'
import { compareLengthsInToEqual, compareTimesInToMatchObject } from './test-matchers.ts'
import { sayTimesAsElsewhere } from './test-times.ts'

// Bun 1.3.10 closes an ended child's extra pipe numbers (fd 3 and up, as Playwright's Chromium has) a second time
// when it collects the child, and by then a number may belong to a pipe or socket of a later test file. The
// runner's browser host keeps such children for that reason (RUN-06); the whole run keeps them from its start
// (DSK-13: without it, a file's Chromium stopped answering mid-file in 3 of 8 full runs).
keepBunChildPipes()

// Bun 1.3.10 can break a new worker once a worker that imported Tailwind has ended: the app compiler's modules are
// not found or the process crashes. The app tests' compilers are kept for the whole run (DSK-13: without it, the app
// builds of 9 files failed in a full run, each with "Module not found" and a name of NUL bytes or spaces).
keepAppBuildWorkers()

// Bun 1.4.5 passes over times in `toMatchObject`, so a test that looks at one in this way would prove nothing.
compareTimesInToMatchObject()
// Nor does it see that a list has more entries than expected in `toEqual`, when these are `undefined`.
compareLengthsInToEqual()

// `bun test --parallel` names its workers as Jest does, and Playwright refuses to start in a program that has this name: a test that starts
// `playwright test` was red in a part of a run, and right alone
delete process.env.JEST_WORKER_ID

if (process.platform === 'darwin') {
  // Apple's words for a time differ from those of every other system, and of Chromium on a Mac
  sayTimesAsElsewhere()
  // Bun tells the end of a very short program there before anybody can listen: every fourth command of a test hung
  tellEndsAfterStarts()
}

// GitHub's Windows names its temporary folder in the short form of DOS (C:\Users\RUNNER~1). Git and the system answer with the long one, and a
// test that compares both is red there and on no other computer
if (process.platform === 'win32') process.env.TEMP = process.env.TMP = realpathSync.native(tmpdir())

const testConfigDir = mkdtempSync(join(tmpdir(), 'nexgile-test-config-'))
process.env.NEXGILE_CONFIG_DIR = testConfigDir

process.on('exit', () => {
  try {
    rmSync(testConfigDir, { recursive: true, force: true })
  } catch {
    // Best effort: the OS cleans the temp folder eventually.
  }
})
