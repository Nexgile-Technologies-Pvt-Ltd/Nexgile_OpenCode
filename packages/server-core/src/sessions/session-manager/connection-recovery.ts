import { getDefaultLlmConnection, getLlmConnection } from '@nexgile/shared/config'
import type { SessionManager } from '../SessionManager'
import { agentIsMidWork } from './agent-runtime'
import { sessionLog } from './runtime'

const pending = new WeakMap<SessionManager, Map<string, Promise<void>>>()

/** Rebind an orphaned chat to the app default, after its current response has finished. */
export async function recoverMissingSessionConnection(this: SessionManager, sessionId: string): Promise<void> {
  let locks = pending.get(this)
  if (!locks) { locks = new Map(); pending.set(this, locks) }
  const existing = locks.get(sessionId)
  if (existing) return existing
  const managed = this.sessions.get(sessionId)
  if (!managed?.llmConnection || getLlmConnection(managed.llmConnection) || managed.isProcessing) return
  const slug = getDefaultLlmConnection()
  const target = slug ? getLlmConnection(slug) : undefined
  if (!target?.defaultModel || agentIsMidWork(managed)) return
  const recovery = this.updateSessionModel(sessionId, managed.workspace.id, target.defaultModel, target.slug)
  locks.set(sessionId, recovery)
  try { await recovery } finally { locks.delete(sessionId) }
}

/** Includes hidden coordinators, thread sessions and archived/lazily loaded chats. */
export async function recoverRemovedConnection(this: SessionManager, slug: string): Promise<void> {
  for (const managed of this.sessions.values()) {
    if (managed.llmConnection !== slug) continue
    try {
      await this.recoverMissingSessionConnection(managed.id)
    } catch (error) {
      // Keep its unavailable state and replacement picker if the default cannot be used.
      sessionLog.warn(`Could not replace removed connection for ${managed.id}:`, error)
    }
  }
}
