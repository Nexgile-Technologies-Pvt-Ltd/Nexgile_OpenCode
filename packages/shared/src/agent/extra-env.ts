/**
 * Extra environment variables for the commands an agent runs (RUN-04): the cloud runner installs its
 * workspace secrets here (`apps/cloud-runner/src/workspace-secrets.ts`), so the agent processes it
 * starts (the Claude CLI through `buildClaudeSubprocessEnv`, the Pi agent's subprocess) and their
 * Bash commands see them, while the runner's own `process.env` never holds them. The desktop app
 * never calls `setExtraCommandEnv`, so nothing changes there.
 *
 * The provider is read each time an agent process starts: a changed set reaches processes started
 * after the change, and a running one keeps the environment it started with. `extraCommandEnvKey()`
 * names the set (server-core's restart signature, `runtime-config.ts`), so a session's agent started
 * with another set is started again before its next message: a command already running keeps the old
 * set, the next one gets the new. The provider must leave
 * out the variables a connection sets (`CLAUDE_AUTH_ENV_KEYS`, `MANAGED_ANTHROPIC_AUTH_ENV_KEYS`), so
 * a secret can never replace the session's AI connection; the builders apply the connection's own
 * variables after these in any case.
 *
 * CTL-6: a chat gets only those secrets that its rules allow. Code that knows for which chat it asks does so inside `forChat`; everybody
 * else gets what the rules of the workspace allow.
 *
 * Only `node:crypto` and pure code: options.ts and the Pi subprocess import this file.
 */
import { createHash } from 'node:crypto'
import { matchesGlob } from '../managed-settings/match.ts'
import { rulesOfSession } from '../rule-sets/in-force.ts'

export type ExtraCommandEnvProvider = () => Readonly<Record<string, string>>

let provider: ExtraCommandEnvProvider | null = null
let plainProvider: ExtraCommandEnvProvider | null = null

/** Installs (or with `null` removes) the provider. */
export function setExtraCommandEnv(next: ExtraCommandEnvProvider | null): void {
  provider = next
}

/**
 * Installs (or with `null` removes) variables that are no secrets: those that the workspace's environment gives to every
 * command (MCH-3). A secret of the same name wins, and output is never masked with their values.
 */
export function setPlainCommandEnv(next: ExtraCommandEnvProvider | null): void {
  plainProvider = next
}

/** A copy of the current extra variables, the secrets among them; `{}` without a provider or when the provider throws. */
export function getExtraCommandEnv(): Record<string, string> {
  return { ...read(plainProvider), ...getSecretCommandEnv() }
}

/** Only those that hold secrets. */
export function getSecretCommandEnv(): Record<string, string> {
  const all = read(provider)
  const { secrets } = rulesOfSession(null)
  return secrets ? Object.fromEntries(Object.entries(all).filter(([name]) => secrets.some((entry) => matchesGlob(entry, name)))) : all
}

function read(from: ExtraCommandEnvProvider | null): Record<string, string> {
  if (!from) return {}
  try {
    const out: Record<string, string> = {}
    for (const [name, value] of Object.entries(from())) {
      if (typeof value === 'string') out[name] = value
    }
    return out
  } catch {
    return {}
  }
}

/**
 * A short digest of the current extra variables (names and values), or `undefined` when there are none
 * (always on the desktop). It changes exactly when the set does; it is kept only in memory.
 */
export function extraCommandEnvKey(): string | undefined {
  const env = getExtraCommandEnv()
  const names = Object.keys(env).sort()
  if (names.length === 0) return undefined
  const hash = createHash('sha256')
  for (const name of names) hash.update(`${name}=${env[name]}\0`)
  return hash.digest('hex').slice(0, 16)
}
