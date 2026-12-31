/**
 * LIV-3: the helpers of an answer of Ask the agent (`spec_agent_chat_helpers`). The agent asks them with its
 * tool `ask_helpers`; the project's runner runs them (packages/server-core/src/handlers/rpc/agent-helpers.ts) and tells the
 * instance that holds the turn (turns.ts) of every change.
 *
 * - `helperRows` and `writeHelpers` store what the runner told, with the text and the steps (steps.ts `writeProgress`): each change
 *   takes a `seq` of the answer, and of a helper only its last state is kept. The first `AGENT_CHAT_HELPER_LIMITS.perAnswer` are.
 * - `endHelpers` ends with the answer what still works: `stopped`, because of the answer.
 * - `helpersAtOnce` is how many an answer may have at work: the kill switch `specs.agent_helpers`, then what the organisation set
 *   (`settings.specs.helpers`, `orgs.agentHelpers.set`), never more than the runner takes.
 * - `helperOf` reads one with what it told the agent, `stopHelper` ends one: both for the owner of the chat alone.
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_CHAT_HELPER_LIMITS, AGENT_CHAT_LIMITS, type AgentChatHelper, type AgentChatHelperReason, type AgentChatHelperState, type AgentChatHelperWithResult, type StoppedAgentChatHelper } from '@nexgile/platform-client'
import { parseAgentChatCitations, removeAgentChatMarkers } from '@nexgile/shared/specs/agent-chat-prompt'
import type { SpecAgentChatHelper } from '@nexgile/shared/specs/agent-helpers'
import { guidesAsLinks } from '@nexgile/shared/docs/guide-links'
import { codeReferencesAsCitations } from '@nexgile/spec-model/code-reference'
import { ApiError } from '../../http/errors.ts'
import { fitText } from '../fit-text.ts'
import { resolveCitations } from './citations.ts'
import { helpersSetOf } from './limits.ts'
import { withLinksThatOpen } from './own-links.ts'
import type { AgentChatEnv } from './service.ts'
import { ownChat, readMessage } from './store.ts'

/** A helper as it is stored, without what it told the agent. */
export interface HelperRow {
  position: number
  title: string
  state: AgentChatHelperState
  reason: AgentChatHelperReason | null
  costUsd: number
  hasResult: boolean
  stoppedBy: { id: string; name: string } | null
  startedAt: string | null
  endedAt: string | null
}

export const helperId = (position: number): string => `h${position}`
/** The place of the helper `id` among those of its answer, after the `before` ones of its earlier parts (TIM-1), or null when an answer cannot have it. */
export function helperPosition(id: string, before = 0): number | null {
  const n = /^h([1-9][0-9]?)$/.exec(id)?.[1]
  return n !== undefined && Number(n) + before <= AGENT_CHAT_HELPER_LIMITS.perAnswer ? Number(n) + before : null
}

const isOpen = (state: AgentChatHelperState): boolean => state === 'waiting' || state === 'running'

// ── while the answer is written ─────────────────────────────────────────────

/** A helper to be written: all that is known of it, so that a write that is tried again writes the same. */
export interface HelperChange {
  is: 'helper'
  position: number
  helper: SpecAgentChatHelper
  startedAt: number | null
  endedAt: number | null
}

/** What the runner told of the helpers of one turn, with when each began and ended. */
export class TurnHelpers {
  private readonly known = new Map<number, { startedAt: number | null; ended: boolean }>()

  /** `before`: the helpers of the answer's earlier parts. */
  constructor(private readonly before = 0) {}

  /** The change to write; null for one that the answer cannot have, or that comes after the helper's end. */
  change(helper: SpecAgentChatHelper, at: number): HelperChange | null {
    const position = helperPosition(helper.id, this.before)
    if (position === null) return null
    const known = this.known.get(position) ?? { startedAt: null, ended: false }
    if (known.ended) return null
    // one that failed or was stopped before it worked never began
    const startedAt = known.startedAt ?? (helper.state === 'running' || helper.state === 'done' ? at : null)
    const ended = !isOpen(helper.state)
    this.known.set(position, { startedAt, ended })
    return { is: 'helper', position, helper, startedAt, endedAt: ended ? at : null }
  }
}

/** Writes the last state of each helper; `seq` is the place of the change in the answer. */
export async function writeHelpers(tx: OrgTx, messageId: string, changes: ReadonlyArray<HelperChange & { seq: number }>): Promise<void> {
  if (changes.length === 0) return
  const last = new Map(changes.map((c) => [c.position, c]))
  const rows = [...last.values()].map(({ position, helper, startedAt, endedAt, seq }) => ({
    position,
    title: helper.title,
    state: helper.state,
    reason: helper.reason,
    cost_usd: helper.costUsd,
    result: helper.result ?? null,
    seq,
    started_at: startedAt === null ? null : new Date(startedAt).toISOString(),
    ended_at: endedAt === null ? null : new Date(endedAt).toISOString(),
  }))
  await tx.named('specs.agent_chat.helpers_write')`
    insert into spec_agent_chat_helpers as h (org_id, message_id, position, title, state, reason, cost_usd, result, seq, started_at, ended_at)
    select ${tx.orgId}, ${messageId}, r.position, r.title, r.state, r.reason, r.cost_usd, r.result, r.seq, r.started_at, r.ended_at
    from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as r(position integer, title text, state text, reason text, cost_usd numeric, result text, seq integer, started_at timestamptz, ended_at timestamptz)
    on conflict (org_id, message_id, position) do update
      set state = excluded.state, reason = excluded.reason, cost_usd = excluded.cost_usd, result = excluded.result, seq = excluded.seq, started_at = excluded.started_at, ended_at = excluded.ended_at
      where h.state in ('waiting', 'running')`
}

/** The answer ends, and with it each helper that still works or waits. Returns how many; each takes one `seq` after `seq`. */
export async function endHelpers(tx: OrgTx, message: { id: string; seq: number }, at: Date): Promise<number> {
  const ended = await tx.named('specs.agent_chat.helpers_end')<{ position: number }>`
    update spec_agent_chat_helpers h set state = 'stopped', reason = 'answer', seq = ${message.seq} + r.n, ended_at = greatest(${at}, h.started_at)
    from (select position, (row_number() over (order by position))::int as n from spec_agent_chat_helpers where org_id = ${tx.orgId} and message_id = ${message.id} and state in ('waiting', 'running')) r
    where h.org_id = ${tx.orgId} and h.message_id = ${message.id} and h.position = r.position
    returning h.position`
  return ended.length
}

// ── how many ────────────────────────────────────────────────────────────────

/** How many helpers an answer may have at work at the same time: 0 while the kill switch is off, or when the organisation wants none. */
export async function helpersAtOnce(tx: OrgTx, isOn: boolean): Promise<number> {
  if (!isOn) return 0
  const [org] = await tx.named('specs.agent_chat.helpers_setting')<{ helpers: unknown }>`
    select settings->'specs'->'helpers' as helpers from organizations where id = ${tx.orgId} and deleted_at is null`
  return org ? helpersSetOf(org.helpers) : 0
}

// ── reading ─────────────────────────────────────────────────────────────────

/** The helpers of a message, as `RawMessage.helpers` (store.ts): in the order they were asked. */
export const helpersColumn = (tx: OrgTx) =>
  tx.fragment`case when helpers_seq is not null then (select jsonb_agg(jsonb_build_object('position', h.position, 'title', h.title, 'state', h.state, 'reason', h.reason, 'costUsd', h.cost_usd,
      'hasResult', h.result is not null, 'stoppedBy', case when u.id is not null then jsonb_build_object('id', u.id, 'name', coalesce(u.display_name, '')) end, 'startedAt', h.started_at, 'endedAt', h.ended_at) order by h.position)
    from spec_agent_chat_helpers h left join users u on u.id = h.stopped_by
    where h.org_id = spec_agent_chat_messages.org_id and h.message_id = spec_agent_chat_messages.id) end as helpers`

const iso = (at: string | null): string | null => (at === null ? null : new Date(at).toISOString())

/** A helper for the API. */
export const helperJson = (h: HelperRow): AgentChatHelper => ({
  id: helperId(h.position),
  title: h.title,
  state: h.state,
  reason: h.reason,
  stoppedBy: h.reason === 'person' ? h.stoppedBy : null,
  startedAt: iso(h.startedAt),
  endedAt: iso(h.endedAt),
  costUsd: Number(h.costUsd),
  hasResult: h.hasResult,
})

/** The event `helper` for each one that changed after `seq` and up to the answer's, as it is now. */
export async function helpersSince(tx: OrgTx, answer: { id: string; seq: number; helpers: readonly HelperRow[]; helpersSeq: number | null }, seq: number): Promise<Array<{ seq: number; helper: AgentChatHelper }>> {
  if (answer.helpersSeq === null || answer.helpersSeq <= seq) return []
  const changed = await tx.named('specs.agent_chat.helpers_since')<{ position: number; seq: number }>`
    select position, seq from spec_agent_chat_helpers where org_id = ${tx.orgId} and message_id = ${answer.id} and seq > ${seq} and seq <= ${answer.seq} order by seq`
  return changed.flatMap((c) => {
    const row = answer.helpers.find((h) => h.position === c.position)
    return row ? [{ seq: c.seq, helper: helperJson(row) }] : []
  })
}

/** 404 for a helper of somebody else's chat, of a message that is no answer of the chat, and for one the answer does not have. */
async function ownHelper(tx: OrgTx, userId: string, ids: { chatId: string; messageId: string; helperId: string }) {
  const chat = await ownChat(tx, ids.chatId, userId)
  const message = await readMessage(tx, ids.messageId)
  const position = helperPosition(ids.helperId)
  const row = message?.chatId === chat.id && message.role === 'agent' ? message.helpers.find((h) => h.position === position) : undefined
  if (!message || !row) throw new ApiError('not_found')
  return { chat, message, row }
}

/**
 * One helper of an answer, with what it told the agent. Its text is stored as the agent got it; the links are made as those of an
 * answer are (service.ts `finishTurnIn`), for who reads it and as things are now: a marker of what they may not open goes.
 */
export async function helperOf(tx: OrgTx, userId: string, ids: { chatId: string; messageId: string; helperId: string }): Promise<{ projectId: string; helper: AgentChatHelperWithResult }> {
  const { chat, message, row } = await ownHelper(tx, userId, ids)
  const [told] = await tx.named('specs.agent_chat.helper_result')<{ result: string | null }>`
    select result from spec_agent_chat_helpers where org_id = ${tx.orgId} and message_id = ${message.id} and position = ${row.position}`
  const helper = helperJson(row)
  if (!told?.result) return { projectId: chat.projectId, helper: { ...helper, result: told?.result ?? null, citations: [] } }
  const text = await withLinksThatOpen(tx, chat.projectId, codeReferencesAsCitations(guidesAsLinks(told.result)))
  const found = await resolveCitations(tx, { userId, projectId: chat.projectId, chatId: chat.id, messageId: message.id }, parseAgentChatCitations(text))
  const result = fitText(removeAgentChatMarkers(text, found.dropped), AGENT_CHAT_HELPER_LIMITS.resultChars)
  return { projectId: chat.projectId, helper: { ...helper, result, citations: found.citations.filter((c) => result.includes(c.marker)).slice(0, AGENT_CHAT_LIMITS.citationsPerMessage) } }
}

// ── the stop of one ─────────────────────────────────────────────────────────

/**
 * The owner of the chat stops one helper: who did it is kept, then the runner is told, which says that it stopped. A helper or
 * an answer that has ended stays as it is, so a second press does nothing. 503 when the runner cannot be told: the helper goes on.
 */
export async function stopHelper(env: AgentChatEnv, orgId: string, userId: string, ids: { chatId: string; messageId: string; helperId: string }): Promise<{ projectId: string } & StoppedAgentChatHelper> {
  const read = () => env.db.withOrg(orgId, (tx) => ownHelper(tx, userId, ids), { userId, name: 'specs.agent_chat.helper' })
  const before = await env.db.withOrg(
    orgId,
    async (tx) => {
      const own = await ownHelper(tx, userId, ids)
      if (own.message.status !== 'streaming' || !isOpen(own.row.state)) return { ...own, stops: false }
      const rows = await tx.named('specs.agent_chat.helper_stopped_by')<{ position: number }>`
        update spec_agent_chat_helpers set stopped_by = ${userId}
        where org_id = ${tx.orgId} and message_id = ${own.message.id} and position = ${own.row.position} and state in ('waiting', 'running') returning position`
      return { ...own, stops: rows.length > 0 }
    },
    { userId, name: 'specs.agent_chat.stop_helper' },
  )
  const { chat, message, row } = before
  if (!before.stops || !env.stopHelper) return { projectId: chat.projectId, stopped: false, helper: helperJson(row) }
  let stopped: boolean
  try {
    stopped = await env.stopHelper({ orgId, chatId: chat.id, messageId: message.id, userId, helperId: helperId(row.position - (message.work?.helpersAt ?? 0)) })
  } catch (err) {
    env.logger.warn('Ask the agent: a helper was not stopped', { event: 'specs.agent_chat.helper_not_stopped', org_id: orgId, chat_id: chat.id, message_id: message.id, reason: (err as { reason?: string }).reason ?? 'error' })
    throw new ApiError('unavailable', 'The helper could not be stopped just now. Try again.')
  }
  return { projectId: chat.projectId, stopped, helper: helperJson((await read()).row) }
}
