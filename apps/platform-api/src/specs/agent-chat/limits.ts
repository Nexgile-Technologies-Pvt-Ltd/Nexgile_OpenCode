/**
 * The limits of Ask the agent (SAG-09 step 7), checked when a person sends a message, in the transaction that stores
 * it, after the chat's row lock and under SAG-01's organisation lock (`lockOrgAgentJobs`):
 *
 * - one answer at a time per chat: 409 `turn_in_progress` (the partial unique index holds it too);
 * - at most `AGENT_CHAT_LIMITS.messagesPerChat` (200) messages per chat, questions and answers together: the question
 *   and its answer must both fit, else 409 `chat_full` (start a new chat);
 * - `SPECS_AGENT_CHAT_TURNS_PER_PERSON_PER_DAY` (60) answers a person asks for in an organisation in a UTC day, the
 *   answers of their deleted chats included: 429 `rate_limited` with `Retry-After` (the next UTC midnight);
 * - the organisation's daily agent cost (`SPECS_AGENT_ORG_DAILY_COST_USD`, SAG-01's `agentSpendToday`, where a streaming
 *   answer reserves `SPECS_AGENT_CHAT_MAX_COST_USD`): 402 `quota_exceeded` with `details.limitKey:
 *   'specs.agent.daily_cost'`.
 *
 * The decisions are pure (`dailyTurnsDecision`, `chatRoomDecision`), unit-tested without a database.
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_CHAT_LIMITS } from '@nexgile/platform-client'
import { utcDay } from '../agent-jobs/limits.ts'

export type DailyTurnsDecision = { allowed: true; used: number } | { allowed: false; used: number; retryAfterSeconds: number; resetsAt: Date }

/** `used` answers today against `limit` a day; refused at the limit until the next UTC midnight. */
export function dailyTurnsDecision(used: number, limit: number, nowMs: number): DailyTurnsDecision {
  if (used < limit) return { allowed: true, used }
  const resetsAt = utcDay(nowMs).end
  return { allowed: false, used, retryAfterSeconds: Math.max(1, Math.ceil((resetsAt.getTime() - nowMs) / 1000)), resetsAt }
}

/** Whether a question and its answer still fit in a chat that holds `messageCount` messages. */
export function chatRoomDecision(messageCount: number, max: number = AGENT_CHAT_LIMITS.messagesPerChat): boolean {
  return messageCount + 2 <= max
}

/** The answers `userId` asked for in the organisation since the UTC midnight of `nowMs` (deleted chats count). */
export async function personTurnsToday(tx: OrgTx, userId: string, nowMs: number): Promise<number> {
  const { start } = utcDay(nowMs)
  const rows = await tx.named('specs.agent_chat.person_turns_today')<{ n: number }>`
    select count(*)::int as n
    from spec_agent_chat_messages m join spec_agent_chats c on c.org_id = m.org_id and c.id = m.chat_id
    where m.org_id = ${tx.orgId} and c.user_id = ${userId} and m.role = 'agent' and m.created_at >= ${start}`
  return rows[0]?.n ?? 0
}
