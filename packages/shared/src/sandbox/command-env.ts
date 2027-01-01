/**
 * What the engine's own spawns leave out of a command's environment in the cloud (RUN-16).
 *
 * The cloud runner sets a rule at start (`setCommandEnvRule`): the names a command never gets from the runner's
 * `process.env` (every `NEXGILE_RUNNER_*` variable, the AI connection credentials `ClaudeAgent.postInit` writes
 * there, GitHub tokens). The spawn sites that build a command's environment from `process.env` apply it:
 * stdio MCP servers (`mcp/client.ts`, `mcp/validation.ts`), skill `!` commands, the Pi agent's subprocess
 * (`agent/pi-agent/subprocess.ts`, whose Bash commands inherit what it gets) and the Claude CLI
 * (`agent/options.ts`, which keeps its own connection's variables and has the SDK sandbox deny them to its Bash
 * commands, `sandbox/claude-sdk.ts`). The desktop never sets one, so `withoutDeniedEnv` returns its input
 * unchanged there.
 *
 * The Pi subprocess needs a few variables its commands must not see (the connection's provider variables, such as
 * a Bedrock key): it is told their names in `COMMAND_ENV_DENY_ENV`, and its sandboxed Bash removes them
 * (`stripDeniedCommandEnv`).
 */

export type CommandEnvRule = (name: string) => boolean

let rule: CommandEnvRule | null = null

/** Installs (or with `null` removes) the rule: true for a name a command must not get. */
export function setCommandEnvRule(next: CommandEnvRule | null): void {
  rule = next
}

export function getCommandEnvRule(): CommandEnvRule | null {
  return rule
}

function denied(name: string): boolean {
  if (!rule) return false
  try {
    return rule(name)
  } catch {
    // A rule that throws denies nothing more than it did
    return false
  }
}

/**
 * A copy of `env` with only string values and without the names the rule denies, except those `keep` names (the
 * Claude CLI's own connection variables: its commands lose them through the SDK sandbox's `credentials.envVars`).
 */
export function withoutDeniedEnv(env: Readonly<Record<string, string | undefined>>, keep?: (name: string) => boolean): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue
    if (denied(name) && !keep?.(name)) continue
    out[name] = value
  }
  return out
}

/** `always` plus every name of `env` the rule denies, once each (what a sandboxed command must not see). */
export function deniedEnvNames(env: Readonly<Record<string, string | undefined>>, always: readonly string[] = []): string[] {
  return [...new Set([...always, ...Object.keys(env).filter(denied)])]
}

/** Comma-separated names a process's commands must not get (the Pi subprocess's provider variables). */
export const COMMAND_ENV_DENY_ENV = 'NEXGILE_COMMAND_ENV_DENY'

/**
 * Comma-separated names of the variables that hold secrets, beside those variables: in a session's `envOverrides`, a
 * project's environment and the Pi subprocess. A command does not get it; what it prints is masked with it
 * (`agent/secret-output.ts`).
 */
export const SECRET_ENV_NAMES_ENV = 'NEXGILE_SECRET_ENV_NAMES'

/** The folder on the `PATH` of an agent's process that is for its own file tools (`agent-view.ts`). */
export const AGENT_SEARCH_ENV = 'NEXGILE_VIEW_SEARCH'

/** `env` without the names `COMMAND_ENV_DENY_ENV` lists, without that variable itself, and without the folder of the file tools' own programs. */
export function stripDeniedCommandEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const denied = new Set((env[COMMAND_ENV_DENY_ENV] ?? '').split(',').map(name => name.trim()).filter(Boolean))
  denied.add(COMMAND_ENV_DENY_ENV)
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && !denied.has(name)) out[name] = value
  }
  const search = env[AGENT_SEARCH_ENV]
  // Only a runner has it, so the folders of PATH stand between `:`. The pages read this module too, and have no `node:path`
  if (search && out.PATH) out.PATH = out.PATH.split(':').filter(folder => folder !== search).join(':')
  return out
}
