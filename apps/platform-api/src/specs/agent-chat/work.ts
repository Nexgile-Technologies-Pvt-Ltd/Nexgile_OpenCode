/**
 * TIM-1: a request to write takes the time it needs. Its answer goes on over several parts, each a turn of its own on the runner with a new
 * token, up to `SPECS_AGENT_CHAT_REQUEST_TIMEOUT_MS` (an hour) and `SPECS_AGENT_CHAT_REQUEST_MAX_COST_USD` (or what the organisation set,
 * `requestUsd`). Only with the switch `specs.full_depth`; without it an answer has one turn, as before.
 *
 * - **Which answers.** Those with a workflow's time and cost (workflow-caps.ts), but the ones that only have helpers read for them. A request to
 *   write is one of them, from its words, or from the moment on when the agent begins to write or its own list says so.
 * - **The state** is `spec_agent_chat_messages.work` (`StoredWork`): which part runs, until when it may go on, what the parts before it cost. The
 *   answer streams until the last part ended, so the chat, its queue and its stream know one answer.
 * - **What follows a part** is decided in the transaction that ends it (`afterPart`, service.ts `goOnIn`): the next part begins at once when the
 *   part's time, money or context was over and something is left, or after a wait when the model or the workspace did not answer. The answer ends
 *   when nothing is left, the person has to say something, a limit is reached, or two parts in a row brought nothing.
 * - **Money.** Each part reserves its own cap in the organisation's day, under the same lock as every other agent work. The day's room is shared: a
 *   part takes at most a third of what is left of it (`capOfPart`), so ten requests at once all get a part, and ask again when it is used.
 * - **Whoever holds the answer says so** every `WORK_BEAT_MS` (`work_beat_at`). The watchdog looks each `WORK_WATCH_MS`: when nobody said anything for
 *   `WORK_GONE_MS`, the server that held it is gone, and the next part begins on the one that looked. The number of the part keeps them apart: a
 *   write of a part that is over changes nothing.
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentChatErrorCode, AgentChatTodo, AgentChatWork, AgentWorkEnd } from '@nexgile/platform-client'
import type { SpecsAgentConfig } from '../../config.ts'
import type { LongRun } from './workflow-caps.ts'
import { pagesJson, titlesLeft, titlesWritten, type StoredPage } from './written-pages.ts'

/** How often the server that holds an answer says so, how often somebody looks, and after how long without a word it is gone. */
export const WORK_BEAT_MS = 15_000
export const WORK_WATCH_MS = 45_000
export const WORK_GONE_MS = 75_000
/** A part shorter than this would do nothing but read what the ones before it did. */
export const WORK_PART_MIN_MS = 60_000
/** What a part needs at least, in US dollars: a few requests to a small model. */
export const WORK_PART_MIN_USD = 0.05
/** The waits before the next part when the model or the workspace does not answer: about eight minutes in all. */
export const WORK_WAITS_MS: readonly number[] = [15_000, 30_000, 60_000, 120_000, 240_000]
/** Parts in a row without anything written, or any line of the list done, until the work ends. */
export const WORK_QUIET_PARTS = 2

/** How the work of an answer stands, as `spec_agent_chat_messages.work` holds it. */
export interface StoredWork {
  kind: LongRun
  /** The part that runs, or that waits to begin, from 1. */
  part: number
  startedAt: string
  until: string
  maxCostUsd: number
  /** What the parts before this one cost, and the tool calls they made. */
  spentUsd: number
  toolCalls: number
  /** This part: when it began, how long it may take, and what it may cost. */
  partAt: string
  partMs: number
  partUsd: number
  /** How long the answer's text was, and how many helpers it had, when this part began. */
  textAt: number
  helpersAt: number
  /** What was there when this part began (`progressOf`). */
  seen: { writes: number; done: number }
  /** Parts in a row that brought nothing, and that ended because something did not answer. */
  quiet: number
  failures: number
  /** The next part waits until then. */
  waitsUntil?: string
  /** The server that held the part before is gone, and its turn may still run on the runner: what it had cost when it was last heard. */
  takesOver?: { costUsd: number }
  endedWhy?: AgentWorkEnd
  needsUsd?: number | null
  /** Where the parts before read each repository (`FinishTurnInput.commits`). */
  commits?: Record<string, string>
}

/** The runs that go on: every one that writes something. Helpers alone only read. */
export const goesOverParts = (kind: LongRun): boolean => kind !== 'helpers'

const at = (ms: number) => new Date(ms).toISOString()

/** The longest one part may take. */
export const partMsOf = (config: Pick<SpecsAgentConfig, 'chatTimeoutMs' | 'chatWorkflowTimeoutMs' | 'chatRequestTimeoutMs'>): number =>
  Math.min(Math.max(config.chatTimeoutMs, config.chatWorkflowTimeoutMs), Math.max(config.chatTimeoutMs, config.chatRequestTimeoutMs))

/** The work of an answer whose first part begins, or began, at `nowMs`. */
export function firstPart(config: Pick<SpecsAgentConfig, 'chatTimeoutMs' | 'chatWorkflowTimeoutMs' | 'chatRequestTimeoutMs'>, kind: LongRun, { nowMs, maxCostUsd, partUsd }: { nowMs: number; maxCostUsd: number; partUsd: number }): StoredWork {
  return {
    kind,
    part: 1,
    startedAt: at(nowMs),
    until: at(nowMs + Math.max(config.chatTimeoutMs, config.chatRequestTimeoutMs)),
    maxCostUsd,
    spentUsd: 0,
    toolCalls: 0,
    partAt: at(nowMs),
    partMs: partMsOf(config),
    partUsd,
    textAt: 0,
    helpersAt: 0,
    seen: { writes: 0, done: 0 },
    quiet: 0,
    failures: 0,
  }
}

/** What `work` holds, or null when it holds none (a plain answer, or one from before TIM-1). */
export function workOf(raw: unknown): StoredWork | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const w = raw as Partial<StoredWork>
  return typeof w.kind === 'string' && Number.isInteger(w.part) && typeof w.startedAt === 'string' && typeof w.until === 'string' ? (w as StoredWork) : null
}

/** Whether the work of a streaming answer goes on: it has some, and nothing ended it. */
export const isAtWork = (work: StoredWork | null): work is StoredWork => work !== null && work.endedWhy === undefined

// ── money ───────────────────────────────────────────────────────────────────

const cents = (usd: number) => Math.floor(Math.round(usd * 1e6) / 100) / 10_000

/**
 * The cap of one part: a workflow's, at most a third of what is left of the day (so that others get theirs), at least `leastUsd` while there is as
 * much, and never more than the request has left. Null: there is not even the least.
 */
export function capOfPart({ mostUsd, leastUsd, roomUsd, requestLeftUsd }: { mostUsd: number; leastUsd: number; roomUsd: number; requestLeftUsd: number }): number | null {
  const cap = cents(Math.min(mostUsd, requestLeftUsd, Math.max(leastUsd, roomUsd / 3)))
  return cap > 0 && cap <= roomUsd + 1e-9 && cap >= Math.min(leastUsd, WORK_PART_MIN_USD) - 1e-9 ? cap : null
}

/**
 * What the rest will cost, from what the parts so far did for their money. Null when nobody can say: nothing is written yet, or nobody knows what is
 * left.
 */
export function needsUsd(spentUsd: number, seen: Seen): number | null {
  const units = seen.titles > 0 ? { done: seen.titles, left: seen.titlesLeft } : { done: seen.done, left: seen.left }
  if (units.done === 0 || units.left === 0 || spentUsd <= 0) return null
  return Math.max(0.01, Math.ceil((spentUsd / units.done) * units.left * 100) / 100)
}

// ── what is there, and what is left ─────────────────────────────────────────

export interface Seen {
  /** What the answer wrote so far, of any kind: it only grows. */
  writes: number
  /** Lines of the agent's list that are done, and those that are not. */
  done: number
  left: number
  /** Titles of its pages that are written, and that it planned and did not write. */
  titles: number
  titlesLeft: number
  /** The answer did anything at all. */
  began: boolean
}

/** What a streaming answer has. */
export function progressOf(message: { writes: number; proposals: readonly unknown[]; todo: AgentChatTodo | null; stepCount: number; costUsd: number | null; pages: readonly StoredPage[] }): Seen {
  const lines = message.todo?.lines ?? []
  const titles = message.pages.reduce((n, p) => n + titlesWritten(p), 0)
  return {
    writes: Math.max(message.writes, message.proposals.length) + titles,
    done: lines.filter((l) => l.state === 'done').length,
    left: lines.filter((l) => l.state === 'open' || l.state === 'doing').length + (message.todo?.more ?? 0),
    titles,
    titlesLeft: message.pages.reduce((n, p) => n + titlesLeft(p).length, 0),
    began: message.stepCount > 0 || (message.costUsd ?? 0) > 0,
  }
}

// ── what follows a part ─────────────────────────────────────────────────────

/** How a part ended, as its runner said, or as this server found it. */
export interface PartEnd {
  status: 'done' | 'failed' | 'canceled'
  errorCode?: AgentChatErrorCode | null | undefined
  /** It was asked to end, because its time was over. */
  partOver?: boolean | undefined
  /** It ended with questions to the person. */
  asked: boolean
  /** Of the lines of the list that are left, one says that something is still to be written. */
  writingLeft: boolean
}

export type NextStep = ({ goes: 'now' } | { goes: 'later'; waitMs: number } | { ends: AgentWorkEnd }) & Pick<StoredWork, 'quiet' | 'failures'>

/** The ends of a part that another part cannot mend. */
const FINAL: Partial<Record<AgentChatErrorCode, AgentWorkEnd>> = { feature_disabled: 'stopped', limit_reached: 'day', running_limit: 'failed', runner_time_limit: 'plan', plan_limit: 'plan', budget_ended: 'budget', code_unavailable: 'failed' }

/** What follows the part of `work` that ended. The limits of time and money are the caller's (`goOnIn`): this says whether there is anything to go on with. */
export function afterPart(work: Pick<StoredWork, 'kind' | 'part' | 'seen' | 'quiet' | 'failures'>, end: PartEnd, seen: Seen): NextStep {
  const progressed = seen.writes > work.seen.writes || seen.done > work.seen.done
  const same = { quiet: work.quiet, failures: work.failures }
  if (end.status === 'canceled') return { ends: 'stopped', ...same }
  if (end.status === 'done') {
    if (end.asked) return { ends: 'done', ...same }
    // it had to stop, and nobody knows that all is done: it goes on. One that ended by itself goes on only for what it planned to write
    const more = end.partOver ? seen.titlesLeft > 0 || seen.left > 0 || seen.done === 0 : work.kind === 'writing' && (seen.titlesLeft > 0 || end.writingLeft)
    if (!more) return { ends: 'done', ...same }
    // it was told what its list still has, had nothing to add, and each title that it planned is there: it only left its list behind
    if (work.part > 1 && !progressed && !end.partOver && seen.titles > 0 && seen.titlesLeft === 0) return { ends: 'done', ...same }
    return again(work.quiet, progressed)
  }
  const code = end.errorCode ?? 'turn_failed'
  const final = FINAL[code]
  if (final) return { ends: final, ...same }
  if (code === 'timeout' || code === 'cost_limit' || code === 'context_full') return again(work.quiet, progressed)
  // its calls failed again and again: once more from a new beginning when it had come further before that, and else it would only do the same
  if (code === 'mistakes') return progressed ? again(work.quiet, true) : { ends: 'mistakes', ...same }
  // the model or the workspace did not answer. What never began is told at once, as any answer is; a server that went away in the first
  // seconds, as at each new version, takes no request with it
  if (work.part === 1 && !seen.began && code !== 'lost') return { ends: 'failed', ...same }
  const failures = progressed ? 1 : work.failures + 1
  if (failures > WORK_WAITS_MS.length) return { ends: 'failed', quiet: work.quiet, failures }
  if (code === 'lost' && failures === 1) return { goes: 'now', quiet: work.quiet, failures }
  return { goes: 'later', waitMs: WORK_WAITS_MS[failures - 1]!, quiet: work.quiet, failures }
}

function again(before: number, progressed: boolean): NextStep {
  const quiet = progressed ? 0 : before + 1
  return quiet >= WORK_QUIET_PARTS ? { ends: 'stuck', quiet, failures: 0 } : { goes: 'now', quiet, failures: 0 }
}

// ── who holds it ────────────────────────────────────────────────────────────

/** A write for part `part` of a longer answer (none: for one with a single part): nothing once another part runs. */
export const ofPart = (tx: OrgTx, part: number | undefined) => tx.fragment`coalesce((work ->> 'part')::int, 1) = ${part ?? 1}::int`

/** Says that this server holds part `part` of the answer; false when another one has gone on since. */
export async function beat(tx: OrgTx, messageId: string, part: number, now: Date): Promise<boolean> {
  const rows = await tx.named('specs.agent_chat.work_beat')<{ id: string }>`
    update spec_agent_chat_messages set work_beat_at = ${now}
    where id = ${messageId} and org_id = ${tx.orgId} and status = 'streaming' and work is not null and (work ->> 'part')::int = ${part} and not jsonb_exists(work, 'waitsUntil') returning id`
  return rows.length > 0
}

/** The part waited for the project's code or for a workspace: its time begins now, and the request's hour ends as much later. */
export async function beginAfterWait(tx: OrgTx, messageId: string, part: number, nowMs: number): Promise<void> {
  const [row] = await tx.named('specs.agent_chat.work_waited')<{ work: unknown }>`
    select work from spec_agent_chat_messages where id = ${messageId} and org_id = ${tx.orgId} and status = 'streaming' for no key update`
  const work = workOf(row?.work)
  if (!work || work.part !== part) return
  const waitedMs = Math.max(0, nowMs - Date.parse(work.partAt))
  await tx.named('specs.agent_chat.work_began')`
    update spec_agent_chat_messages set work = work || ${JSON.stringify({ partAt: at(nowMs), until: at(Date.parse(work.until) + waitedMs) })}::text::jsonb
    where id = ${messageId} and org_id = ${tx.orgId} and status = 'streaming' and work is not null and (work ->> 'part')::int = ${part}`
}

/** What the turn of the part before cost beyond what was known of it. */
export async function costMore(tx: OrgTx, messageId: string, part: number, usd: number): Promise<void> {
  await tx.named('specs.agent_chat.part_cost')`
    update spec_agent_chat_messages set work = work || jsonb_build_object('spentUsd', (work ->> 'spentUsd')::numeric + ${usd}::numeric), cost_usd = coalesce(cost_usd, 0) + ${usd}::numeric
    where id = ${messageId} and org_id = ${tx.orgId} and status = 'streaming' and work is not null and ${ofPart(tx, part)}`
}

// ── for the page ────────────────────────────────────────────────────────────

/** The work of an answer for its person. */
export function workJson(work: StoredWork, message: { costUsd: number | null; proposals: ReadonlyArray<{ id: string; kind: string }>; pages: readonly StoredPage[] }): AgentChatWork {
  return {
    part: work.part,
    startedAt: work.startedAt,
    until: work.until,
    costUsd: Math.max(work.spentUsd, message.costUsd ?? 0),
    maxCostUsd: work.maxCostUsd,
    ...(work.waitsUntil ? { waitsUntil: work.waitsUntil } : {}),
    ...(work.endedWhy ? { endedWhy: work.endedWhy } : {}),
    ...(work.needsUsd !== undefined ? { needsUsd: work.needsUsd } : {}),
    pages: pagesJson(message.pages, message.proposals),
  }
}
