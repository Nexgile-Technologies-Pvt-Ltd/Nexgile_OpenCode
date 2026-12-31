/**
 * MCH-13: the sign-in of a session's commands to the organisation's cloud accounts, in the cloud. What there is, is the host's to say
 * (`SessionManager.setCloudSignInHost`, the cloud runner's `cloud-sign-in/`): it is asked before each turn, its variables reach the commands of the agent, and
 * the agent hears which accounts it is signed in to.
 */
import { cloudSignInNote } from '@nexgile/shared/sandbox'
import type { SessionManager } from '../SessionManager'
import { btwRootSessionId } from './btw'
import type { ManagedSession } from './managed-session'
import { comesFrom } from './turn-persons'

/** Before the agent of a turn is made. Never throws. */
export async function beginTurnCloud(this: SessionManager, managed: ManagedSession): Promise<void> {
  const host = this.cloudSignInHost
  if (!host) return
  managed.turnClouds = await host.turnBegins(managed.id)
  // The agent's program keeps the environment it began with; the conversation goes on in a new one
  if (managed.agent && managed.agentCloudEnv !== cloudEnvOf.call(this, managed)) await this.disposeManagedAgentRuntime(managed, 'another sign-in to a cloud')
}

const cloudEnvOf = function (this: SessionManager, managed: ManagedSession): string {
  return JSON.stringify(this.cloudSignInHost?.commandEnv(managed.id) ?? {})
}

/** What the commands of the agent that is made now get for it. */
export function agentCloudEnv(this: SessionManager, managed: ManagedSession): Record<string, string> {
  managed.agentCloudEnv = cloudEnvOf.call(this, managed)
  managed.toldClouds = undefined
  return this.cloudSignInHost?.commandEnv(managed.id) ?? {}
}

/** What the agent hears about it with the turn that begins, or null: nothing changed since it heard it last. */
export function turnCloudNote(managed: ManagedSession): string | null {
  const note = cloudSignInNote(managed.turnClouds ?? [])
  if (note === null || note === managed.toldClouds) return null
  managed.toldClouds = note
  return note
}

/** What a session works at, for whoever signs its commands in: the chat that it belongs to, its folder, and whom and what the work comes from. */
export function signInWorkOf(this: SessionManager, sessionId: string): { chat: string; folder: string | undefined; from: string[] } | null {
  const managed = this.sessions.get(sessionId)
  return managed ? { chat: btwRootSessionId(this, managed), folder: managed.workingDirectory, from: comesFrom(managed) } : null
}
