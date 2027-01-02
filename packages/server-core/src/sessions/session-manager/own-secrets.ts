/**
 * CTL-8: the secrets of one person in a workspace that several people share. What there is, is the host's to say (`SessionManager.setOwnSecretsHost`, the cloud
 * runner's `own-secrets/`): it is asked before each turn, the commands of the agent find what it laid out for the person of the turn, and the agent hears the names.
 */
import { ownSecretsNote } from '@nexgile/shared/sandbox'
import type { SessionManager } from '../SessionManager'
import type { ManagedSession } from './managed-session'
import { gitPersonOf } from './turn-persons'

/**
 * The one person whose secrets the session's commands may have now; null: nobody's. They asked for the work themselves: not a token of the organisation for them, nor
 * a schedule or an event. And nothing of the work came in from outside, as with a door or an automation: whoever wrote that could ask for the value.
 */
export function ownSecretsPersonOf(managed: Parameters<typeof gitPersonOf>[0]): string | null {
  const who = gitPersonOf(managed)
  if (who.kind !== 'person') return null
  return (managed.work?.from ?? []).every((from) => from.startsWith('person:') || from.startsWith('task:')) ? who.id : null
}

/** Before the agent of a turn is made, and before its sign-in to the clouds, which leaves room for a key that somebody has. Never throws. */
export async function beginTurnSecrets(this: SessionManager, managed: ManagedSession): Promise<void> {
  const host = this.ownSecretsHost
  if (!host) return
  managed.turnSecrets = await host.turnBegins(managed.id) ?? undefined
  // The agent's program keeps the environment and the sandbox it began with; the conversation goes on in a new one
  if (managed.agent && managed.agentSecretsEnv !== envOf.call(this, managed)) await this.disposeManagedAgentRuntime(managed, "another person's secrets")
}

const envOf = function (this: SessionManager, managed: ManagedSession): string {
  return JSON.stringify(this.ownSecretsHost?.commandEnv(managed.id) ?? {})
}

/** What the commands of the agent that is made now get for it: where to look, never a value. */
export function agentSecretsEnv(this: SessionManager, managed: ManagedSession): Record<string, string> {
  this.ownSecretsHost?.agentBegins(managed.id)
  managed.agentSecretsEnv = envOf.call(this, managed)
  if (managed.turnSecrets) managed.toldSecrets = undefined
  return this.ownSecretsHost?.commandEnv(managed.id) ?? {}
}

/** What the agent hears about it with the turn that begins, or null: nothing changed since it heard it last. */
export function turnSecretsNote(managed: ManagedSession): string | null {
  const note = ownSecretsNote(managed.turnSecrets ?? null, managed.toldSecrets !== undefined)
  if (note === managed.toldSecrets) return null
  managed.toldSecrets = managed.turnSecrets ? note ?? undefined : undefined
  return note
}
