/**
 * Guests of a project and the agent (SGN-10, docs/specs/guests.md): what they ask is paid for by the organisation, so they may only
 * when it lets its guests (`org_guest_settings.ai_enabled`, off at first), and each for as many answers a month (UTC) as it says.
 * Beside the limits that hold for everybody (limits.ts). For a member nothing here applies.
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentChatMessage, AgentChatWork } from '@nexgile/platform-client'

export interface GuestAgentUse {
  /** Answers a month; 0: guests do not ask the agent here. */
  allowed: number
  /** Answers of this month, those of deleted chats included. */
  used: number
  /** The first moment of the next month. */
  resetsAt: Date
}

/** What `userId` may still ask as a guest, or null for somebody who is none. */
export async function guestAgentUse(tx: OrgTx, userId: string, nowMs: number): Promise<GuestAgentUse | null> {
  const now = new Date(nowMs)
  const month = (n: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + n, 1))
  const [row] = await tx.named('specs.agent_chat.guest_use')<{ allowed: number; used: number }>`select allowed, used from guest_agent_use(${userId}, ${month(0)})`
  return row ? { ...row, resetsAt: month(1) } : null
}

/** A helper as a guest is told it (`answerForGuest`). */
export const helperForGuest = <H extends { costUsd: number }>(helper: H): H => ({ ...helper, costUsd: 0 })

/** TIM-1: the work of an answer without what it costs. */
export const workForGuest = ({ needsUsd: _needs, ...work }: AgentChatWork): AgentChatWork => ({ ...work, costUsd: null, maxCostUsd: null })

/** An answer as a guest is told it: what it cost is between the organisation and whoever it pays. */
export const answerForGuest = (m: AgentChatMessage): AgentChatMessage => ({ ...m, costUsd: null, ...(m.work ? { work: workForGuest(m.work) } : {}), ...(m.helpers ? { helpers: m.helpers.map(helperForGuest) } : {}) })
