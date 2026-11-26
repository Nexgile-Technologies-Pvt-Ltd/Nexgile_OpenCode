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
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const testConfigDir = mkdtempSync(join(tmpdir(), 'nexgile-test-config-'))
process.env.NEXGILE_CONFIG_DIR = testConfigDir

process.on('exit', () => {
  try {
    rmSync(testConfigDir, { recursive: true, force: true })
  } catch {
    // Best effort: the OS cleans the temp folder eventually.
  }
})
