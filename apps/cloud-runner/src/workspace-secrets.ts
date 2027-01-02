/**
 * The workspace's secrets for commands (RUN-04 step 3, Proposed): PLT-15's `GET /internal/v1/runner/secrets`
 * (`{ env, version }`, PLT-09's `resolveForWorkspace`), kept in memory and handed to the agent processes
 * through `@nexgile/shared/agent/extra-env`, so an agent's Bash commands see them.
 *
 * - Never in the runner's own `process.env`, never in a file; every value is registered for log
 *   redaction (`registerSecretValue`).
 * - A name a connection sets (`CLAUDE_AUTH_ENV_KEYS`, `MANAGED_ANTHROPIC_AUTH_ENV_KEYS`, passed in as
 *   `reserved`) is skipped, so a secret cannot replace the workspace's AI connection;
 *   `secrets.name_skipped` is logged once per name and version.
 * - Names and values larger than 1 MiB together are passed in name order up to that size, the rest
 *   skipped (`secrets.env_too_large`, once per version): Linux limits one `exec`'s environment and
 *   arguments together, usually to 2 MiB.
 * - A refetch (the heartbeat answer's `secretsVersion` changed) replaces the set for processes started
 *   afterwards; one already running keeps the environment it started with. `onChange` hears of it: the next commands
 *   of a chat's program that goes on get the new values another way (`own-secrets/changed.ts`).
 * - The answer's `platformEnv` (the platform's own OAuth client values, PLT-15 step 4) is kept apart from
 *   `env`: registered for redaction and offered to the engine through `platformEnv()` and `onPlatformEnv` (WEB-16:
 *   `setBuiltInOAuthClients`), never to commands, so no agent command can print the platform's values. A workspace
 *   secret of the same name is the customer's own and reaches commands as usual.
 */
import { WorkspaceSecretsResponse } from '@nexgile/platform-client/internal'
import { logEvent, registerSecretValue } from './log.ts'
import { PlatformApiError, type PlatformApi } from './platform-api.ts'

export const MAX_COMMAND_ENV_BYTES = 1024 * 1024

export interface WorkspaceSecretsOptions {
  api: PlatformApi
  token: () => string
  reserved: ReadonlySet<string>
  maxBytes?: number
  /** Called with `platformEnv` after each fetch, and with `{}` by `clear()` (WEB-16: the engine's built-in OAuth clients). */
  onPlatformEnv?: (env: Readonly<Record<string, string>>) => void
  /** Called after each fetch but the first that brought other variables for commands. */
  onChange?: (before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>) => void
}

export interface WorkspaceSecrets {
  /** The version of the set in use, or null before the first fetch. */
  readonly version: string | null
  /** Fetches the set (the start, and each change of `secretsVersion`). Throws on a failed fetch; the old set stays. */
  refresh(): Promise<void>
  /** What commands get: a frozen copy, safe to spread. */
  commandEnv(): Readonly<Record<string, string>>
  /** The platform's own values for the engine (WEB-16's hosted sign-in): never for commands or files. */
  platformEnv(): Readonly<Record<string, string>>
  /** Forgets every value (shutdown). */
  clear(): void
}

export function createWorkspaceSecrets(opts: WorkspaceSecretsOptions): WorkspaceSecrets {
  const maxBytes = opts.maxBytes ?? MAX_COMMAND_ENV_BYTES
  let version: string | null = null
  let env: Readonly<Record<string, string>> = Object.freeze({})
  let platformEnv: Readonly<Record<string, string>> = Object.freeze({})
  const skippedLogged = new Set<string>()
  const tooLargeLogged = new Set<string>()

  return {
    get version() { return version },
    async refresh() {
      let answer: WorkspaceSecretsResponse
      try {
        answer = await opts.api.call({ method: 'GET', route: 'secrets', token: opts.token(), schema: WorkspaceSecretsResponse })
      } catch (error) {
        logEvent('secrets.fetch', { result: 'failed', status: error instanceof PlatformApiError ? error.status : null, version }, 'warn')
        throw error
      }
      for (const value of Object.values(answer.env)) registerSecretValue(value)
      for (const value of Object.values(answer.platformEnv)) registerSecretValue(value)
      const built = buildCommandEnv(answer.env, opts.reserved, maxBytes)
      for (const name of built.reserved) {
        const key = `${answer.version}\0${name}`
        if (skippedLogged.has(key)) continue
        skippedLogged.add(key)
        logEvent('secrets.name_skipped', { name, version: answer.version, reason: 'the AI connection sets this variable' }, 'warn')
      }
      if (built.tooLarge.length > 0 && !tooLargeLogged.has(answer.version)) {
        tooLargeLogged.add(answer.version)
        logEvent('secrets.env_too_large', { version: answer.version, maxBytes, kept: Object.keys(built.env).length, skipped: built.tooLarge }, 'warn')
      }
      const before = env
      env = Object.freeze(built.env)
      platformEnv = Object.freeze({ ...answer.platformEnv })
      opts.onPlatformEnv?.(platformEnv)
      const previous = version
      version = answer.version
      logEvent('secrets.fetch', { result: 'ok', version, previous, names: Object.keys(env).length, platformNames: Object.keys(platformEnv).length })
      if (previous !== null && [...new Set([...Object.keys(before), ...Object.keys(env)])].some(name => before[name] !== env[name])) opts.onChange?.(before, env)
    },
    commandEnv: () => env,
    platformEnv: () => platformEnv,
    clear() {
      env = Object.freeze({})
      platformEnv = Object.freeze({})
      opts.onPlatformEnv?.(platformEnv)
    },
  }
}

/** The variables commands get: reserved names out, then in name order up to `maxBytes` (`NAME=value\0` each). */
export function buildCommandEnv(all: Record<string, string>, reserved: ReadonlySet<string>, maxBytes: number): { env: Record<string, string>; reserved: string[]; tooLarge: string[] } {
  const env: Record<string, string> = {}
  const skipped: string[] = []
  const tooLarge: string[] = []
  let bytes = 0
  for (const name of Object.keys(all).sort()) {
    if (reserved.has(name)) {
      skipped.push(name)
      continue
    }
    const value = all[name]!
    const size = Buffer.byteLength(name) + 1 + Buffer.byteLength(value) + 1
    if (tooLarge.length > 0 || bytes + size > maxBytes) {
      tooLarge.push(name)
      continue
    }
    bytes += size
    env[name] = value
  }
  return { env, reserved: skipped, tooLarge }
}

/**
 * The first fetch at start: retried until `deadlineMs` (60 s) has passed, then `false` (the runner exits
 * 75 and `/ready` never turned 200). A 4xx answer is the platform's refusal and ends it at once.
 */
export async function fetchInitialSecrets(secrets: WorkspaceSecrets, opts: { deadlineMs: number; pauseMs: number; sleep?: (ms: number) => Promise<void>; now?: () => number }): Promise<boolean> {
  const now = opts.now ?? (() => performance.now())
  const sleep = opts.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)))
  const started = now()
  for (;;) {
    try {
      await secrets.refresh()
      return true
    } catch (error) {
      const status = error instanceof PlatformApiError ? error.status : null
      const refused = (status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429) || (error instanceof PlatformApiError && error.code === 'invalid_answer')
      const elapsed = now() - started
      if (refused || elapsed >= opts.deadlineMs) return false
      await sleep(Math.min(opts.pauseMs, Math.max(0, opts.deadlineMs - elapsed)))
    }
  }
}
