/**
 * RUN-21: where the runner's Git sandbox lives, which Git it runs and the sandbox settings of each call. Shared by
 * the runner (`start.ts`) and the sandbox process (`host.ts`).
 */
import { accessSync, constants, readFileSync, statSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { egressAllowListFromEnv, readSandboxSettings, type SandboxSettings } from '@nexgile/shared/sandbox'
import { shimScript } from './shim.ts'

/** The Git sandbox's folder in the image: beside the credential socket. */
export const RUN_GIT_SANDBOX_DIR = '/run/nexgile/git-sandbox'
/**
 * The image's shim folder (infra/Dockerfile.runner, first on its `PATH`). `/run/nexgile` is mounted `noexec` in every
 * deployment (infra/runner/security/profile.json), so a shim the runner wrote there could not run: the image writes
 * it at build time instead, owned by root and read-only, for the runner's folder and Bun (`scripts/write-git-shim.ts`).
 * Every command's sandbox hides its parent folder (`runnerHiddenPaths`), so a command's own `git` is the real one.
 */
export const IMAGE_SHIM_DIR = '/opt/nexgile/git-sandbox/bin'

/** The Git sandbox's folder: beside the credential socket in `/run/nexgile` when it is writable, else `~/.nexgile`. */
export function gitSandboxDir(homeDir: string): string {
  try {
    accessSync('/run/nexgile', constants.W_OK)
    return RUN_GIT_SANDBOX_DIR
  } catch {
    return join(homeDir, '.nexgile', 'git-sandbox')
  }
}

/**
 * `shimDir` when its `git` is the shim the runner would write for `dir` and `runtime` (same bytes, executable, owned
 * by root or by this process's user, writable by no one else), else null: the runner then writes its own into
 * `<dir>/bin`, and a stale or foreign shim first on `PATH` fails the start-up probe (`probeSyncGit`).
 */
export function preinstalledShimDir(dir: string, runtime: string, shimDir: string = IMAGE_SHIM_DIR): string | null {
  const file = join(shimDir, 'git')
  try {
    const stat = statSync(file)
    if (!stat.isFile() || (stat.mode & 0o022) !== 0 || (stat.mode & 0o111) === 0) return null
    const uid = typeof process.getuid === 'function' ? process.getuid() : 0
    if (stat.uid !== 0 && stat.uid !== uid) return null
    return readFileSync(file, 'utf8') === shimScript({ dir, runtime }) ? shimDir : null
  } catch {
    return null
  }
}

/** The first `git` on `PATH` that is a file this process may run, skipping `skip` (the shim's own folder). */
export function findRealGit(path: string | undefined, skip: readonly string[] = []): string | null {
  for (const dir of (path ?? '').split(delimiter)) {
    if (!dir || skip.includes(dir) || !dir.startsWith('/')) continue
    const candidate = join(dir, 'git')
    try {
      accessSync(candidate, constants.X_OK)
      return candidate
    } catch { /* keep looking */ }
  }
  return null
}

/**
 * The settings the Git launcher's sandbox reads before each call: the person's, on and required, with the network `limited`
 * and the allow-list the workspace's egress limit (`NEXGILE_EGRESS_ALLOWED_DOMAINS`), so a narrower list a member
 * chose for agent commands never stops the runner's own fetches, and nothing reaches past the limit.
 */
export function gitSandboxSettings(env: NodeJS.ProcessEnv = process.env, read: () => SandboxSettings = () => readSandboxSettings(undefined, env)): SandboxSettings {
  const stored = read()
  const limit = egressAllowListFromEnv(env)
  return { ...stored, enabled: true, requireSandbox: true, network: 'limited', allowedDomains: limit ?? stored.allowedDomains }
}
