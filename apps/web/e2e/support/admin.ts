/**
 * Platform-api scripts against the local stack (PLT-01 step 2: run from the package folder with the stack's env):
 * `platformScript(args)`, and `setFlag(key, ...options)` for OPS-16's `admin flags set` (for example
 * `setFlag('cloud.tasks.start', '--deny-org', org.slug)`: one organisation only, since `flags kill` would turn the
 * feature off for every parallel test). The env file names paths as `${NEXGILE_REPO_ROOT}/…`, which Bun expands
 * from the process environment.
 */
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { REPO_ROOT } from './people.ts'

const run = promisify(execFile)
const PLATFORM_DIR = join(REPO_ROOT, 'apps', 'platform-api')

export async function platformScript(args: string[]): Promise<string> {
  const env = { ...process.env, NEXGILE_REPO_ROOT: REPO_ROOT }
  const { stdout } = await run('bun', ['--env-file=../../infra/.env.local', ...args], { cwd: PLATFORM_DIR, env, timeout: 60_000 })
  return stdout
}

export function setFlag(key: string, ...options: string[]): Promise<string> {
  return platformScript(['src/admin/cli.ts', 'flags', 'set', key, ...options, '--reason', 'e2e', '--operator', 'e2e@example.test'])
}
