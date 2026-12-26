/**
 * THR-17 (issue #158): trying several ways at one task, as the Coding Agent's `threadAttempts.ts`
 * and `attemptCost.ts` decide it.
 *
 * - The coordinator's `start_attempts` posts an **attempts card**: 2 to 4 attempts at one task, each
 *   with the profile (an AI connection), model and effort it runs on and what it is expected to
 *   cost, the total, and what the estimate is based on. Nothing starts until the person's **Start**,
 *   or their go in words.
 * - Each attempt is a thread in a worktree of its own, titled "title (attempt N of M)"; its task
 *   asks it to leave its work uncommitted and open no pull request.
 * - **Compare side by side** shows the attempts in columns (state, result, changed files with line
 *   counts and the diff, last steps); **Keep this one** resolves the others, their work saved.
 *
 * Expected cost: an attempt is a thread, so it is expected to use what a thread of the project
 * used: the median of the project's last threads (their sessions' usage), else of the person's last
 * chats, else a typical thread (`TYPICAL_THREAD`), priced at the attempt's model. With at least
 * `SAME_PROFILE_MIN` of those on the attempt's own connection, the median of what they cost is taken
 * instead. A model with no known price: "cost not known".
 *
 * Pure and browser-safe: the card and the side by side view use the same rules.
 */

import type { ModelPricing } from '../config/models.ts'
import { THREADS_TITLE_MAX, type AttemptsCostBasis, type PlannedAttempt, type ProjectChatEntry, type ThreadRecord, type ThreadReport } from './types.ts'
import type { ThreadStep } from './pane.ts'

export type AttemptsCard = Extract<ProjectChatEntry, { kind: 'attempts_card' }>

/** The newest past threads or chats an estimate takes, at most. */
export const COST_SAMPLES = 20

/** Past sessions on the attempt's own connection it takes to use what they cost instead of pricing tokens. */
export const SAME_PROFILE_MIN = 3

/** At most this many threads side by side. */
export const THREADS_MAX_SIDE_BY_SIDE = 4

/** A column's diff is cut here (characters). */
export const SIDE_BY_SIDE_DIFF_MAX = 200_000

/** A column shows at most this many of the thread's last steps; the thread pane has them all. */
export const SIDE_BY_SIDE_STEPS = 60

/** What a session used, as its token usage keeps it. */
export interface UsageSample {
  /** When it was last used (ms), for "the newest". */
  at: number
  costUsd: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheCreationTokens: number
  /** The connection (profile) it ran on, by slug. */
  connection?: string
}

/** Token counts of one typical thread. */
export interface ThreadUsage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheCreationTokens: number
}

/** A typical thread, for a person with no past chat: a small change in a repository, read mostly from the provider's cache. */
export const TYPICAL_THREAD: ThreadUsage = {
  inputTokens: 40_000,
  outputTokens: 12_000,
  cacheCreationTokens: 80_000,
  cacheReadTokens: 600_000,
}

/** The samples an estimate is based on, and what the card says they were. */
export interface CostSamples {
  basis: AttemptsCostBasis
  /** Empty for a typical thread. */
  items: readonly UsageSample[]
}

const usedSomething = (item: UsageSample) => item.costUsd > 0 || item.inputTokens + item.outputTokens > 0

/**
 * The project's threads when any used something, else the person's chats, newest first, at most
 * `COST_SAMPLES`. A session that cost nothing and read nothing (empty or failed) says nothing.
 */
export function costSamples(threads: readonly UsageSample[], chats: readonly UsageSample[]): CostSamples {
  const newest = (items: readonly UsageSample[]) => [...items].filter(usedSomething).sort((a, b) => b.at - a.at).slice(0, COST_SAMPLES)
  const fromThreads = newest(threads)
  if (fromThreads.length > 0) return { basis: { kind: 'threads', count: fromThreads.length }, items: fromThreads }
  const fromChats = newest(chats)
  if (fromChats.length > 0) return { basis: { kind: 'chats', count: fromChats.length }, items: fromChats }
  return { basis: { kind: 'typical', count: 0 }, items: [] }
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

/** The median of each count, or a typical thread with none. */
export function typicalUsage(items: readonly UsageSample[]): ThreadUsage {
  if (items.length === 0) return TYPICAL_THREAD
  return {
    inputTokens: median(items.map(i => i.inputTokens)),
    outputTokens: median(items.map(i => i.outputTokens)),
    cacheReadTokens: median(items.map(i => i.cacheReadTokens)),
    cacheCreationTokens: median(items.map(i => i.cacheCreationTokens)),
  }
}

/** What `usage` costs at a model's prices (USD per million tokens). */
export function priceUsage(pricing: ModelPricing, usage: ThreadUsage): number {
  return (usage.inputTokens * pricing.input
    + usage.outputTokens * pricing.output
    + usage.cacheReadTokens * (pricing.cacheRead ?? pricing.input)
    + usage.cacheCreationTokens * (pricing.cacheWrite ?? pricing.input)) / 1_000_000
}

/** To the cent, and never below one when it costs anything: "about $0.00" would say it is free. */
function roundCents(usd: number): number {
  if (usd <= 0) return 0
  return Math.max(0.01, Math.round(usd * 100) / 100)
}

/**
 * One attempt's expected dollars: what the samples on its own connection cost, when there are
 * enough of them, else their typical use at its model's price; undefined when neither is known.
 * A sample that used tokens and cost nothing ran on a model whose price the app does not know (a
 * company's own endpoint): it says nothing about the cost, and "about $0.00" would say it is free.
 */
export function expectedCost(samples: CostSamples, attempt: { connection?: string; pricing?: ModelPricing }): number | undefined {
  const own = attempt.connection ? samples.items.filter(i => i.connection === attempt.connection && i.costUsd > 0) : []
  if (own.length >= SAME_PROFILE_MIN) return roundCents(median(own.map(i => i.costUsd)))
  if (!attempt.pricing) return undefined
  return roundCents(priceUsage(attempt.pricing, typicalUsage(samples.items)))
}

/** The card's total, when every attempt's cost is known. */
export function attemptsTotal(attempts: readonly PlannedAttempt[]): number | undefined {
  if (attempts.some(a => a.expectedCostUsd === undefined)) return undefined
  return Math.round(attempts.reduce((sum, a) => sum + (a.expectedCostUsd ?? 0), 0) * 100) / 100
}

/** "Add CSV export (attempt 2 of 3)", the title cut to fit 80 characters. */
export function attemptTitle(title: string, index: number, of: number): string {
  const suffix = ` (attempt ${index} of ${of})`
  const room = THREADS_TITLE_MAX - suffix.length
  const cut = title.length <= room ? title : `${title.slice(0, Math.max(1, room - 1)).trimEnd()}…`
  return `${cut}${suffix}`
}

/** What each attempt's task says after the task itself (for the thread, in English as every brief). */
export function attemptTaskNote(index: number, of: number): string {
  const others = of - 1
  return `This is attempt ${index} of ${of} at this task: ${others} other attempt${others === 1 ? ' works' : 's work'} on the same task at the same time, each in its own worktree, on another profile or effort. The person compares the attempts side by side and keeps one. Leave your work uncommitted in your worktree, unless the task above asks for a commit on your branch: then commit it. Do not push or open a pull request unless the person asks.`
}

/** The threads an attempts card started, in their order on the card. */
export function attemptThreads(cardId: string, threads: Iterable<ThreadRecord>): ThreadRecord[] {
  return [...threads].filter(th => th.attempt?.group === cardId).sort((a, b) => (a.attempt?.index ?? 0) - (b.attempt?.index ?? 0))
}

/** THR-17: the threads to show side by side: each once, at most `THREADS_MAX_SIDE_BY_SIDE`. */
export function sideBySideIds(threadIds: readonly string[]): string[] {
  return [...new Set(threadIds.filter(id => typeof id === 'string' && !!id))].slice(0, THREADS_MAX_SIDE_BY_SIDE)
}

/**
 * THR-17: what **Compare attempts side by side** shows from a thread's Overview menu: its attempts
 * (in their order), or the thread alone when it is not one of several attempts.
 */
export function compareAttemptsIds(thread: Pick<ThreadRecord, 'id' | 'attempt'>, threads: Iterable<ThreadRecord>): string[] {
  if (!thread.attempt) return [thread.id]
  return sideBySideIds(attemptThreads(thread.attempt.group, threads).map(th => th.id))
}

/**
 * THR-17: the threads **Add a thread** offers on the side-by-side view: every other thread of the
 * project, the most recently active first; none once four are shown.
 */
export function sideBySideCandidates(shown: readonly string[], threads: Iterable<ThreadRecord>): ThreadRecord[] {
  if (shown.length >= THREADS_MAX_SIDE_BY_SIDE) return []
  const taken = new Set(shown)
  return [...threads]
    .filter(th => !taken.has(th.id))
    .sort((a, b) => (b.lastActivityAt ?? b.createdAt).localeCompare(a.lastActivityAt ?? a.createdAt))
}

/** "Work (claude-sonnet-5-5)": what an attempt runs on; undefined: the default profile. */
export function attemptRunsOn(attempt: Pick<PlannedAttempt, 'connection' | 'connectionName' | 'modelId'>): string | undefined {
  const name = attempt.connectionName ?? attempt.connection
  if (name && attempt.modelId) return `${name} (${attempt.modelId})`
  return name ?? attempt.modelId
}

/** An attempts card as a line of the coordinator's recent chat, with what the person did on it. */
export function attemptsCardChatLine(card: AttemptsCard, decisions: readonly Extract<ProjectChatEntry, { kind: 'decision' }>[] = []): string {
  const rows = card.attempts.map(a => {
    const cost = a.expectedCostUsd === undefined ? 'cost not known' : `about $${a.expectedCostUsd.toFixed(2)}`
    return `attempt ${a.index}: ${attemptRunsOn(a) ?? 'the default profile'}${a.effort ? `, ${a.effort} effort` : ''}, ${cost}`
  })
  const started = decisions.find(d => d.action === 'start_attempts')
  const by = started?.text !== undefined ? 'on the person’s words' : 'by the person'
  const state = !started
    ? 'waiting for the person to Start'
    : `started ${by}${started.threadIds?.length ? ` as ${started.threadIds.join(', ')}` : ''}`
  return `your attempts card (id=${card.id}) “${card.title}”, ${state}: ${rows.join('; ')}`
}

/** What one column of the side by side view shows of a thread. */
export interface SideBySideColumn {
  threadId: string
  /** Its latest report. */
  report?: ThreadReport
  /** What its session has cost so far (USD), when known. */
  costUsd?: number
  /** What it changed since it left its base; absent when that cannot be read (see `noDiff`). */
  diff?: { files: Array<{ path: string; added: number; removed: number }>; patch: string; truncated: boolean }
  /** Why there is no diff: it works in the folder itself, it has not started, its worktree was removed (resolved), or it could not be read. */
  noDiff?: 'in_folder' | 'not_started' | 'removed' | 'unreadable'
  /** Its last steps. */
  steps: ThreadStep[]
  /** It has earlier steps than these. */
  more: boolean
}
