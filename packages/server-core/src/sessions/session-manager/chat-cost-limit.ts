/**
 * What one chat may cost (docs/cloud/home.md, "What a chat may cost"): a person sets it when the chat begins or in its
 * details, and the agent stops there. A turn does not start once the amount is spent, and a running turn is stopped at the
 * first request that reaches it: what the agent wrote stays, and the chat says why it stopped.
 *
 * The amount is what the chat itself shows (`tokenUsage.costUsd` and what the running turn used so far). A model without a
 * known price costs nothing here, so a limit does not stop it. A chat that this one starts for a part of the work gets what
 * is left (`spawn-options.ts`).
 */
import type { Message } from '@nexgile/core/types'
import { setDelegatedTurnCap } from '@nexgile/shared/agent'
import { generateMessageId } from '@nexgile/shared/protocol'
import { assertValidCostLimit, formatUsd, isCostLimitReached } from '@nexgile/shared/projects/usage'
import type { SessionManager } from '../SessionManager'
import type { ManagedSession } from './managed-session'
import { translated } from './project-usage'
import { sessionLog } from './runtime'
import { tokenUsageNow } from './turn-usage-count'

/** A limit as it is stored; throws for what is no amount. */
export function validCostLimit(usd: number | null | undefined): number | undefined {
  assertValidCostLimit(usd)
  return usd ?? undefined
}

function reached(managed: ManagedSession): { limit: string; spent: string } | null {
  const spent = tokenUsageNow(managed)?.costUsd ?? 0
  if (!isCostLimitReached(spent, managed.costLimitUsd)) return null
  return { limit: formatUsd(managed.costLimitUsd!), spent: formatUsd(spent) }
}

/** Why no new turn may start in this chat, or null when it may. */
export function chatCostRefusal(managed: ManagedSession): string | null {
  const amounts = reached(managed)
  if (!amounts) return null
  return translated('chat.costLimit.refused', `This chat has spent ${amounts.spent} of the ${amounts.limit} it may cost. Raise the limit in the chat's details to go on.`, amounts)
}

/** The running turn reached the limit: say why, then stop as the person's Stop does (what the agent wrote stays). */
export async function stopTurnAtCostLimit(this: SessionManager, managed: ManagedSession): Promise<void> {
  if (managed.costLimitUsd === undefined || !managed.isProcessing || managed.stopRequested) return
  const amounts = reached(managed)
  if (!amounts) return
  const text = translated('chat.costLimit.stopped', `The agent stopped: this chat has spent ${amounts.spent} of the ${amounts.limit} it may cost. Raise the limit in the chat's details to go on.`, amounts)
  sessionLog.warn(`Session ${managed.id}: the turn reached the chat's cost limit (${amounts.limit}) and is stopped`)
  await stopAtLimit.call(this, managed, text, 'cost')
}

/** What the agent wrote stays, and the chat says which limit ended the turn. */
async function stopAtLimit(this: SessionManager, managed: ManagedSession, text: string, limit: 'cost' | 'steps'): Promise<void> {
  const notice: Message = { id: generateMessageId(), role: 'info', content: text, timestamp: this.monotonic(), infoLevel: 'warning' }
  managed.messages.push(notice)
  managed.turnLimitNotice = text
  this.persistSession(managed)
  this.sendEvent({ type: 'info', sessionId: managed.id, message: text, level: 'warning', timestamp: notice.timestamp, limit }, managed.workspace.id)
  await this.cancelProcessing(managed.id)
}

/** The chats whose steps are limited here; another limit of the same kind belongs to a part of a larger task and is not touched. */
const limited = new WeakSet<ManagedSession>()

/**
 * How often the model may be asked from now on (`nexgile -p --max-steps`, CLI-1), or null for no limit. The request after the last one
 * ends the turn, and no tool runs any more. False when there is no such chat.
 */
export function setStepLimit(this: SessionManager, sessionId: string, steps: number | null): boolean {
  const managed = this.sessions.get(sessionId)
  if (!managed) return false
  if (steps === null) {
    if (limited.delete(managed)) setDelegatedTurnCap(sessionId, undefined)
    return true
  }
  limited.add(managed)
  setDelegatedTurnCap(sessionId, {
    maxTurns: steps,
    onReached: () => {
      if (!managed.isProcessing || managed.stopRequested) return
      sessionLog.warn(`Session ${sessionId}: the turn reached its ${steps} steps and is stopped`)
      stopAtLimit.call(this, managed, `The agent stopped after ${steps} ${steps === 1 ? 'step' : 'steps'}: it may take no more.`, 'steps')
        .catch((error: unknown) => sessionLog.error(`Session ${sessionId}: could not stop at its limit of steps:`, error))
    },
  })
  return true
}
