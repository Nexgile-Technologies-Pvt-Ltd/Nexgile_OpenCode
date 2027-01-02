/**
 * The key of the AI connection, which the Claude program has in its environment because it signs in with it. It starts the commands of its Bash tool itself,
 * and they inherit it: `printenv` would put the key into the chat, and a build that looks for `ANTHROPIC_API_KEY` would use up the connection's money.
 *
 * In the cloud the sandbox of the commands keeps it from them (RUN-16). On a person's own computer and on a build server their command line begins without it.
 */
import { withStartupManagedAuthEnv } from '../../config/llm-connections.ts'
import { isSandboxForced } from '../../sandbox/settings.ts'
import { secretNamesOf, secretsOf } from '../secret-names.ts'
import { createSecretMask, type SecretMask } from '../secret-output.ts'

type ConnectionEnv = Readonly<Record<string, string>> | null

/**
 * The variables that a command begins without. One that the person set for the app themselves, with the same value, is theirs and stays; a cloud account's key
 * (Bedrock, Vertex) stays too, because commands work with that account.
 */
export function keyVariablesOf(connectionEnv: ConnectionEnv): string[] {
  if (!connectionEnv || isSandboxForced()) return []
  const before = withStartupManagedAuthEnv(process.env)
  return secretNamesOf(connectionEnv).filter((name) => /^(?:ANTHROPIC|CLAUDE)_/.test(name) && before[name] !== connectionEnv[name])
}

let last: { of: ConnectionEnv; mask: SecretMask | null } | null = null
/** Hides its secrets in what a tool answers, however a command came by them. */
export function connectionSecretMask(connectionEnv: ConnectionEnv): SecretMask | null {
  if (!connectionEnv || isSandboxForced()) return null
  if (last?.of !== connectionEnv) last = { of: connectionEnv, mask: createSecretMask(secretsOf(connectionEnv)) }
  return last.mask
}
