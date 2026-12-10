/**
 * RUN-21: where the runner's Git sandbox lives, which Git it runs and the sandbox settings of each call. Shared by
 * the runner (`start.ts`) and the sandbox process (`host.ts`).
 */
import { accessSync, constants } from 'node:fs'
import { delimiter, join } from 'node:path'
import { egressAllowListFromEnv, readSandboxSettings, type SandboxSettings } from '@nexgile/shared/sandbox'

/** The Git sandbox's folder: beside the credential socket in `/run/nexgile` when it is writable, else `~/.nexgile`. */
export function gitSandboxDir(homeDir: string): string {
  try {
    accessSync('/run/nexgile', constants.W_OK)
    return '/run/nexgile/git-sandbox'
  } catch {
    return join(homeDir, '.nexgile', 'git-sandbox')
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
