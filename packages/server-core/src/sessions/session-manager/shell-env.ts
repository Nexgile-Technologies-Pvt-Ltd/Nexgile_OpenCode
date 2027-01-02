/**
 * The environment of the shell that a chat is used from (CLI-1).
 *
 * A person who starts the program in a terminal expects the agent's commands to see what their own commands see there: the virtual
 * environment that they turned on, the profile of their cloud account, the PATH of the project. The engine may have been started by
 * another terminal or be the one of the desktop app, so the program brings its own along. It is kept in memory only, never in a file and
 * never in a log, and a chat has it from its next turn on. What of it is a secret is hidden in what the commands print (`secret-output.ts`).
 */
import { CLAUDE_AUTH_ENV_KEYS, CLAUDE_BEDROCK_ROUTING_ENV_KEYS, CLAUDE_VERTEX_ENV_KEYS } from '@nexgile/shared/agent/connection-env-keys'
import { withShippedTools } from '../../runtime/shipped-tools'
import { secretsOf } from '@nexgile/shared/agent/secret-names'
import { shellSecretsNamed } from '@nexgile/shared/agent/secret-output'
import { withStartupManagedAuthEnv } from '@nexgile/shared/config'
import { isSandboxForced } from '@nexgile/shared/sandbox'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

/** Ours, and those that decide which model answers: they come from the engine and the chat's connection, never from a shell. */
const NOT_FROM_A_SHELL = new Set<string>([...CLAUDE_AUTH_ENV_KEYS, ...CLAUDE_BEDROCK_ROUTING_ENV_KEYS, ...CLAUDE_VERTEX_ENV_KEYS])
const OURS = /^(NEXGILE_|CLAUDE|ANTHROPIC_|BUN_|ELECTRON_)/i

/** What of a shell's environment a chat's commands get. */
export function shellEnvOf(env: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter(([name, value]) =>
    /^[A-Za-z_][\w()]*$/.test(name) && !value.includes('\0') && !OURS.test(name) && !NOT_FROM_A_SHELL.has(name)))
}

const same = (a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean => {
  const names = Object.keys(a)
  return names.length === Object.keys(b).length && names.every((name) => a[name] === b[name])
}

/** The next turn of the chat has it. False when there is no such chat. */
export function setSessionShellEnv(this: SessionManager, sessionId: string, env: Readonly<Record<string, string>>): boolean {
  const managed = this.sessions.get(sessionId)
  if (!managed) return false
  const next = shellEnvOf(env)
  if (!managed.shellEnv || !same(managed.shellEnv, next)) managed.shellEnv = next
  return true
}

/** Before the agent of a turn is made. The agent's program keeps the environment it began with, so another one goes on with the conversation. */
export async function beginTurnShell(this: SessionManager, managed: ManagedSession): Promise<void> {
  if (managed.agent && managed.agentShellEnv !== managed.shellEnv) await this.disposeManagedAgentRuntime(managed, 'the environment of its shell changed')
}

/** What the commands of the agent that is made now get of it. */
export function agentShellEnv(managed: ManagedSession): Record<string, string> {
  managed.agentShellEnv = managed.shellEnv
  return shellSecretsNamed(withShippedTools(managed.shellEnv ?? {}))
}

/**
 * The secrets in the environment that this app was started with. The agent's program gets all of it anyway; these are named here, so that they are hidden in
 * what its commands print. Not in the cloud, where a command gets nothing of it and its secrets come with their names.
 */
export function appsSecrets(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  return isSandboxForced() ? {} : shellSecretsNamed(secretsOf(withStartupManagedAuthEnv(env)))
}
