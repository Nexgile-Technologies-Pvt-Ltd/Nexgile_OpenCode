/**
 * The limits of Ask the agent (SAG-09 step 7), checked when a person sends a message, in the transaction that stores
 * it, after the chat's row lock and under SAG-01's organisation lock (`lockOrgAgentJobs`):
 *
 * - one answer at a time per chat: 409 `turn_in_progress` (the partial unique index holds it too);
 * - at most `AGENT_CHAT_LIMITS.messagesPerChat` (200) messages per chat, questions and answers together: the question
 *   and its answer must both fit, else 409 `chat_full` (start a new chat);
 * - `SPECS_AGENT_CHAT_TURNS_PER_PERSON_PER_DAY` (60) answers a person asks for in an organisation in a UTC day, the
 *   answers of their deleted chats included: 429 `rate_limited` with `Retry-After` (the next UTC midnight) and
 *   `details.reason: 'person_day'`;
 * - the organisation's daily agent cost (`SPECS_AGENT_ORG_DAILY_COST_USD`, SAG-01's `agentSpendToday`, where a streaming
 *   answer reserves `SPECS_AGENT_CHAT_MAX_COST_USD`): 402 `quota_exceeded` with `details.limitKey:
 *   'specs.agent.daily_cost'`.
 *
 * AGT-2.3: what one answer's turn may write through the Specs tools (checked by the MCP server, mcp/agent-turn.ts):
 * `SPECS_AGENT_CHAT_SUGGESTIONS_PER_TURN` (200) suggestions, in at most `SPECS_AGENT_CHAT_DOCUMENTS_PER_TURN` (30)
 * documents with its comments, and `SPECS_AGENT_CHAT_COMMENTS_PER_TURN` (20) comments; the next one is refused with the
 * tool error `limit_reached`. Its proposals are `AGENT_CHAT_LIMITS.proposalsPerMessage` (30). In a comment the agent
 * mentions only members of the project, at most `AGENT_CHAT_LIMITS.mentionsPerComment` (5): any other mention is left
 * as the plain name.
 *
 * The decisions are pure (`dailyTurnsDecision`, `chatRoomDecision`, `reserveTurnWrite`, `releaseTurnWrite`,
 * `keepAgentMentions`), unit-tested without a database.
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_CHAT_HELPER_LIMITS, AGENT_CHAT_LIMITS, COMMENT_MENTION } from '@nexgile/platform-client'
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
    where m.org_id = ${tx.orgId} and c.user_id = ${userId} and m.role = 'agent' and m.created_at >= ${start}
      and not exists (select 1 from recovery_jobs j where j.org_id = m.org_id and j.message_id = m.id)`
  return rows[0]?.n ?? 0
}

// ── AGT-2.3: a turn's writes ─────────────────────────────────────────────────

/** What a turn wrote through the Specs tools (`spec_agent_chat_messages.turn_writes`): counts, and per document. */
export interface TurnWrites {
  suggestions: number
  comments: number
  /** The documents its suggestions and comments are in, with how many of them each holds. */
  documents: Record<string, number>
  /** DFT-2: the differences it wrote down (`report_difference`), and those it found past `DIFFERENCE_LIMITS.perRun`; absent: none. */
  differences?: number
  differencesLeft?: number
}

/** The per-turn limits (the `SPECS_AGENT_CHAT_*_PER_TURN` settings). */
export interface TurnWriteLimits {
  suggestions: number
  documents: number
  comments: number
}

/** One write of a turn: a suggestion (always in a document) or a comment (in a document, or in a work item: null). */
export interface TurnWrite {
  kind: 'suggestion' | 'comment'
  documentId: string | null
}

export type TurnWriteLimit = 'suggestions_per_turn' | 'documents_per_turn' | 'comments_per_turn'

export type TurnWriteDecision = { allowed: true; writes: TurnWrites } | { allowed: false; limit: TurnWriteLimit; max: number; writes: TurnWrites }

const count = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : 0)

/** The counts of differences as they are stored: a turn without any holds none. */
const differencesOf = (w: Pick<TurnWrites, 'differences' | 'differencesLeft'>) => ({ ...(w.differences ? { differences: w.differences } : {}), ...(w.differencesLeft ? { differencesLeft: w.differencesLeft } : {}) })

/** A stored `turn_writes` (null before the first write), read leniently: what is not a positive count is none. */
export function turnWritesOf(raw: unknown): TurnWrites {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const docs = o.documents && typeof o.documents === 'object' && !Array.isArray(o.documents) ? (o.documents as Record<string, unknown>) : {}
  const documents: Record<string, number> = {}
  for (const [id, n] of Object.entries(docs)) if (count(n) > 0) documents[id] = count(n)
  return { suggestions: count(o.suggestions), comments: count(o.comments), documents, ...differencesOf({ differences: count(o.differences), differencesLeft: count(o.differencesLeft) }) }
}

/**
 * Whether the turn may make `write` now, and what it then holds: a suggestion past `limits.suggestions`, a comment past
 * `limits.comments`, or a write in a document the turn has not written in yet once it wrote in `limits.documents`, is
 * refused. A document it already wrote in takes more.
 */
export function reserveTurnWrite(writes: TurnWrites, write: TurnWrite, limits: TurnWriteLimits): TurnWriteDecision {
  if (write.kind === 'suggestion' && writes.suggestions >= limits.suggestions) return { allowed: false, limit: 'suggestions_per_turn', max: limits.suggestions, writes }
  if (write.kind === 'comment' && writes.comments >= limits.comments) return { allowed: false, limit: 'comments_per_turn', max: limits.comments, writes }
  const documents = { ...writes.documents }
  if (write.documentId !== null) {
    if (!Object.hasOwn(documents, write.documentId) && Object.keys(documents).length >= limits.documents) {
      return { allowed: false, limit: 'documents_per_turn', max: limits.documents, writes }
    }
    documents[write.documentId] = (documents[write.documentId] ?? 0) + 1
  }
  return {
    allowed: true,
    writes: {
      ...writes,
      suggestions: writes.suggestions + (write.kind === 'suggestion' ? 1 : 0),
      comments: writes.comments + (write.kind === 'comment' ? 1 : 0),
      documents,
    },
  }
}

/** DFT-2: takes the place of one more difference, when there is one (`max` a turn). */
export function reserveDifference(writes: TurnWrites, max: number): { allowed: boolean; writes: TurnWrites } {
  const has = writes.differences ?? 0
  return has < max ? { allowed: true, writes: { ...writes, differences: has + 1 } } : { allowed: false, writes }
}

/** DFT-2: gives back the place of a difference that was not written down. */
export const releaseDifference = ({ differences, differencesLeft, ...rest }: TurnWrites): TurnWrites => ({ ...rest, ...differencesOf({ differences: Math.max(0, (differences ?? 0) - 1), differencesLeft }) })

/** DFT-2: counts one that was found and not written down because the turn wrote as many as it may. */
export const leaveDifference = (writes: TurnWrites): TurnWrites => ({ ...writes, differencesLeft: (writes.differencesLeft ?? 0) + 1 })

/** Gives back what `reserveTurnWrite` took for a write that then failed: the count, and the document once it holds none. */
export function releaseTurnWrite(writes: TurnWrites, write: TurnWrite): TurnWrites {
  const documents = { ...writes.documents }
  if (write.documentId !== null && Object.hasOwn(documents, write.documentId)) {
    const left = (documents[write.documentId] ?? 0) - 1
    if (left > 0) documents[write.documentId] = left
    else delete documents[write.documentId]
  }
  return {
    ...writes,
    suggestions: Math.max(0, writes.suggestions - (write.kind === 'suggestion' ? 1 : 0)),
    comments: Math.max(0, writes.comments - (write.kind === 'comment' ? 1 : 0)),
    documents,
  }
}

/** The sentence a refused write of a turn answers, for the agent to pass on. */
export function turnLimitMessage(limit: TurnWriteLimit, max: number): string {
  const next = 'say in the answer what you did not do, so that the person can ask for it in a new question.'
  switch (limit) {
    case 'suggestions_per_turn':
      return `This answer made ${max} suggestions, the most one answer may make. Make no more suggestions in it; ${next}`
    case 'documents_per_turn':
      return `This answer suggested or commented in ${max} documents, the most one answer may change. Write in no other document in it; ${next}`
    case 'comments_per_turn':
      return `This answer wrote ${max} comments, the most one answer may write. Write no more comments in it; ${next}`
  }
}

/** A comment body of the agent with the mentions it may keep, the people they name and the names it left as text. */
export interface AgentMentions {
  body: string
  /** The people still mentioned, in order (each once). */
  kept: string[]
  /** The names left as plain text: not members of the project, or past the limit (each once, at most 20). */
  dropped: string[]
}

/**
 * AGT-2.3: the agent mentions only members of the project, at most `max` people a comment. Each mention
 * `@[Name](user:<id>)` of someone `isMember` allows stays (a person mentioned again stays too, counting once), up to
 * `max` people; any other becomes `Name`, the plain name.
 */
export function keepAgentMentions(body: string, isMember: (userId: string) => boolean, max: number = AGENT_CHAT_LIMITS.mentionsPerComment): AgentMentions {
  const kept: string[] = []
  const dropped: string[] = []
  const out = body.replace(new RegExp(COMMENT_MENTION.source, 'g'), (whole: string, name: string, rawId: string) => {
    const userId = rawId.toLowerCase()
    if (kept.includes(userId)) return whole
    if (kept.length < max && isMember(userId)) {
      kept.push(userId)
      return whole
    }
    if (!dropped.includes(name) && dropped.length < 20) dropped.push(name)
    return name
  })
  return { body: out, kept, dropped }
}

/** LIV-3: how many helpers of an answer an organisation wants at work at the same time (`settings.specs.helpers`); one that set nothing has `atOnceStart`. */
export const helpersSetOf = (raw: unknown): number =>
  typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= AGENT_CHAT_HELPER_LIMITS.atOnce ? raw : AGENT_CHAT_HELPER_LIMITS.atOnceStart
