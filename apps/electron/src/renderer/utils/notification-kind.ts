/**
 * Which desktop notification a finished turn gets: success, failure, or
 * "needs your input" when the turn ended on something waiting for the user
 * (a plan to accept, a sign-in to a source).
 */
import type { NotificationKind } from '@nexgile/shared/config/notification-types'

interface TurnMessage {
  role: string
  isIntermediate?: boolean
}

/** Roles that never decide the outcome (tool calls, progress lines, notices). */
const NEUTRAL_ROLES = new Set(['tool', 'status', 'info', 'warning'])

export function classifyTurnEnd(messages: readonly TurnMessage[]): NotificationKind {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!
    if (NEUTRAL_ROLES.has(message.role)) continue
    if (message.role === 'assistant' && message.isIntermediate) continue
    if (message.role === 'error') return 'failure'
    if (message.role === 'plan' || message.role === 'auth-request') return 'needsInput'
    return 'success'
  }
  return 'success'
}
