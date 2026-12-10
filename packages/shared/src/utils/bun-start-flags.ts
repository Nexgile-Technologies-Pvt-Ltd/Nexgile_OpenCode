/**
 * Bun reads `bunfig.toml` (and runs its `preload` scripts) and loads `.env`, `.env.local` and the like from the folder
 * it starts in. A Bun process started in a repository an agent writes would so run the agent's code, or take its
 * variables (`HTTPS_PROXY`, `NODE_TLS_REJECT_UNAUTHORIZED`, `NEXGILE_REAL_GH`), outside any sandbox (RUN-21, #572).
 * These flags turn both off: `--no-env-file`, and `--config` naming an empty file in place of the folder's
 * `bunfig.toml`. Nothing for another runtime.
 */
import { existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Whether `runtime` is a Bun executable (`bun`, `bun.exe`, `bun-1.3.10`, …). */
export function isBunRuntime(runtime: string): boolean {
  const name = runtime.split(/[\\/]/).pop() ?? ''
  return /^bun([-.][0-9a-z.-]*)?(\.exe)?$/i.test(name)
}

/** An empty config file for `--config`: `/dev/null`, or on Windows an empty file in the user's own temp folder. */
export function emptyBunConfigPath(platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32') return '/dev/null'
  const path = join(tmpdir(), 'nexgile-empty-bunfig.toml')
  try {
    if (!existsSync(path)) writeFileSync(path, '')
  } catch { /* Bun then reports the missing file, which is better than reading the folder's */ }
  return path
}

/** The flags to put before the script when `runtime` is Bun; empty otherwise. */
export function bunStartFlags(runtime: string, platform: NodeJS.Platform = process.platform): string[] {
  return isBunRuntime(runtime) ? ['--no-env-file', `--config=${emptyBunConfigPath(platform)}`] : []
}
