/**
 * Threads that wait for others, messages between threads, and a thread's budget (THR-10, issue
 * #151), after the Coding Agent's "Threads that wait for others" and "A thread's budget" in its
 * `docs/THREADS.md`.
 *
 * - **Waits.** A thread waits for at most 10 others of its project. While it waits it is Queued
 *   ("Waits for _title_") and takes no place. It starts once each thread it waits for has
 *   reported finished or is resolved; its worktree starts from that thread's branch (several:
 *   the base with each merged in). When one it waits for fails or is stopped, it waits on the
 *   person instead ("Did not start: _title_, which it waits for, failed: …") until that thread
 *   works or finishes again. Waiting for itself, for a thread not in the project, or in a loop is
 *   refused; so is a wait from a thread that works in the project folder on one with a branch of
 *   its own (the folder never has that work).
 * - **Messages.** A thread may write to the coordinator, and with `message_project` to a thread
 *   it waits for or that waits for it. One thread's messages to another: at most 10 an hour, of
 *   which 3 may run a finished thread again; the same words to the same place within 5 minutes
 *   are not sent again; an inbox takes at most 50 waiting messages.
 * - **Budget.** A thread started with a budget ("$5") shows its spend against it ("$1.20 of
 *   $5.00"). At its budget it stops and asks "Approve: spend up to $5.00 more, past its budget of
 *   $5.00": Approve lets it spend as much again; Deny stops it (Stopped at its budget), and
 *   resuming it or writing to it asks again. Only the person's answer moves a budget.
 *
 * Pure and browser-safe.
 */

import type { ThreadRecord } from './types.ts'
import { wantsWorktree } from './worktrees.ts'
import { THREAD_STATE_LABEL_KEYS, threadState } from './state.ts'

/** A thread waits for at most this many others (the reference's limit). */
export const MAX_WAITS = 10

/** Messaging limits (the reference's `message-limits.json` rules). */
export const MESSAGE_LIMITS = {
  /** Messages from one thread to one recipient in an hour. */
  perHour: 10,
  /** Of those, the ones that may run a finished thread again. */
  runsPerHour: 3,
  /** The same words to the same place within this long are not sent again. */
  repeatMs: 5 * 60_000,
  /** Messages a thread holds unread, at most. */
  inbox: 50,
  /** A message's longest text. */
  textMax: 4_000,
} as const

/** The largest budget a thread can be given, in USD. */
export const MAX_BUDGET_USD = 10_000

const HOUR_MS = 60 * 60_000

type WaitRecord = Pick<ThreadRecord, 'id' | 'title' | 'waitsFor' | 'isolation' | 'mode'>

/**
 * Why `thread` cannot wait for `waitsFor` in a project of `threads`, or undefined when it can.
 * `thread` may be one that is not in `threads` yet (it is being started).
 */
export function waitRefusal(thread: WaitRecord, waitsFor: readonly string[], threads: readonly WaitRecord[]): string | undefined {
  const ids = [...new Set(waitsFor)]
  if (ids.length > MAX_WAITS) return `A thread waits for at most ${MAX_WAITS} others.`
  if (ids.includes(thread.id)) return 'A thread cannot wait for itself.'
  const byId = new Map(threads.map(th => [th.id, th]))
  const unknown = ids.filter(id => !byId.has(id))
  if (unknown.length) return `Not a thread of this project: ${unknown.join(', ')}. Use list_threads for the ids.`
  // A loop: some thread it waits for waits (through others) for it.
  const graph = new Map(threads.map(th => [th.id, th.id === thread.id ? ids : th.waitsFor]))
  graph.set(thread.id, ids)
  const loop = findLoop(thread.id, graph)
  if (loop) {
    const names = loop.map(id => `"${(byId.get(id) ?? thread).title}"`)
    return `These threads would wait for each other forever: ${names.join(', ')}.`
  }
  if (!wantsWorktree(thread)) {
    const branched = ids.map(id => byId.get(id)!).filter(th => wantsWorktree(th))
    if (branched.length) {
      return `"${thread.title}" would work in the project folder, which never has the work of ${branched.map(th => `"${th.title}"`).join(', ')}. Give it a mode that can change code, or start it without the wait.`
    }
  }
  return undefined
}

/** The ids on a cycle through `start`, or undefined. */
function findLoop(start: string, graph: ReadonlyMap<string, readonly string[]>): string[] | undefined {
  const path: string[] = []
  const seen = new Set<string>()
  const visit = (id: string): string[] | undefined => {
    if (id === start && path.length > 0) return [...path]
    if (seen.has(id)) return undefined
    seen.add(id)
    path.push(id)
    for (const next of graph.get(id) ?? []) {
      const found = visit(next)
      if (found) return found
    }
    path.pop()
    return undefined
  }
  return visit(start)
}

/** Whether a thread it waits for lets it start: finished, or resolved (a thread gone from the project too). */
export function waitDone(other: Pick<ThreadRecord, 'resolvedAt' | 'lastReport' | 'running'> | undefined): boolean {
  if (!other) return true
  if (other.resolvedAt) return true
  return !other.running && other.lastReport?.report.outcome === 'finished'
}

/** Whether each thread `thread` waits for lets it start. */
export function waitsMet(thread: Pick<ThreadRecord, 'waitsFor'>, threads: readonly Pick<ThreadRecord, 'id' | 'resolvedAt' | 'lastReport' | 'running'>[]): boolean {
  return thread.waitsFor.every(id => waitDone(threads.find(th => th.id === id)))
}

/** The threads a Queued thread still waits for, in its order. */
export function waitingOn<T extends Pick<ThreadRecord, 'id' | 'resolvedAt' | 'lastReport' | 'running'>>(thread: Pick<ThreadRecord, 'waitsFor'>, threads: readonly T[]): T[] {
  return thread.waitsFor.flatMap(id => {
    const other = threads.find(th => th.id === id)
    return other && !waitDone(other) ? [other] : []
  })
}

/**
 * Whether a thread's end keeps the threads that wait for it from starting: it failed, or it was
 * stopped (by the person, the coordinator or a limit). A thread the app's closing cut off is not
 * a failure; nor is Blocked, which waits on something it names.
 */
export function waitBlockedBy(other: Pick<ThreadRecord, 'resolvedAt' | 'running' | 'lastReport' | 'stopped'> & Partial<Pick<ThreadRecord, 'heldBack'>>): WaitBlock | undefined {
  if (other.resolvedAt || other.running) return undefined
  if (other.stopped && other.stopped.reason !== 'app_closed' && !(other.stopped.reason === 'rules' && (other.heldBack || other.stopped.model))) {
    return other.stopped.reason === 'cost_limit'
      ? { kind: 'budget', why: 'it was stopped at its budget' }
      : { kind: 'stopped', why: 'it was stopped' }
  }
  if (other.lastReport?.report.outcome === 'failed') {
    return { kind: 'failed', why: other.lastReport.report.summary.trim().replace(/\.+$/, '') || 'it failed' }
  }
  return undefined
}

/** Why a thread it waits for keeps it from starting: it failed (`why`: its report), was stopped, or stopped at its budget. */
export interface WaitBlock {
  kind: 'failed' | 'stopped' | 'budget'
  why: string
}

/** The line a card and a row show for a thread that waits: "Waits for “A”", or why it did not start. */
export type ThreadWaitLine =
  | { key: 'threads.waits.waitsFor'; titles: string }
  /** One it waits for is Blocked: it waits on the person, so this one does too, until they answer it. */
  | { key: 'threads.waits.waitsForBlocked'; titles: string }
  | { key: 'threads.waits.didNotStart.failed' | 'threads.waits.didNotStart.stopped' | 'threads.waits.didNotStart.budget'; title: string; why: string }

/** What a thread that has not started says about its waits; undefined when it waits for nothing now. */
export function threadWaitLine(
  thread: Pick<ThreadRecord, 'waitsFor' | 'waitFailed' | 'sessionId' | 'resolvedAt' | 'lastReport'>,
  threads: readonly Pick<ThreadRecord, 'id' | 'title' | 'resolvedAt' | 'lastReport' | 'running'>[],
): ThreadWaitLine | undefined {
  if (thread.sessionId || thread.resolvedAt || thread.lastReport) return undefined
  const quote = (title: string) => `“${title}”`
  if (thread.waitFailed) {
    const other = threads.find(th => th.id === thread.waitFailed!.threadId)
    const kind = thread.waitFailed.kind ?? 'failed'
    return { key: `threads.waits.didNotStart.${kind}`, title: other?.title ?? thread.waitFailed.threadId, why: thread.waitFailed.why }
  }
  const waiting = waitingOn(thread, threads)
  if (waiting.length === 0) return undefined
  // A Blocked one waits on the person (it does not fail the wait): say so, or the wait looks stuck.
  const blocked = waiting.filter(th => !th.running && th.lastReport?.report.outcome === 'blocked')
  if (blocked.length > 0) return { key: 'threads.waits.waitsForBlocked', titles: blocked.map(th => quote(th.title)).join(', ') }
  return { key: 'threads.waits.waitsFor', titles: waiting.map(th => quote(th.title)).join(', ') }
}

/** The i18n key of a thread's state label: a thread stopped at its budget says so (THR-10). */
export function threadStateLabelKey(thread: Parameters<typeof threadState>[0] & Partial<Pick<ThreadRecord, 'resolvedBy' | 'checking' | 'machine' | 'heldBack'>>): string {
  const state = threadState(thread)
  // MCH-2: it has its place in the workstream, and waits for a machine of its own
  if (state === 'queued' && thread.machine?.line) return 'threads.state.waitsForMachine'
  if (state === 'queued' && thread.machine) return 'threads.state.machineStarts'
  // CTL-6: a set of rules leaves it no place now; it goes on by itself
  if (thread.heldBack && state !== 'working' && state !== 'resolved') return thread.heldBack.atOnce === 0 ? 'threads.state.noneAllowed' : 'threads.state.waitsForRules'
  // THR-06: its chat is idle while a check reads its work, which can take minutes.
  if (state === 'working' && thread.running && thread.checking) return 'threads.state.checking'
  if (state === 'stopped' && thread.stopped?.reason === 'cost_limit') return 'threads.state.stoppedAtBudget'
  // THR-12: rewound by the person, idle until their next message.
  if (state === 'stopped' && thread.stopped?.reason === 'rewound') return 'threads.state.rewound'
  // THR-23: Stopped when the app closed, Stopped: the project is paused / was archived.
  if (state === 'stopped' && thread.stopped?.reason === 'app_closed') return 'threads.state.stoppedAppClosed'
  if (state === 'stopped' && thread.stopped?.reason === 'paused') return 'threads.state.stoppedPaused'
  if (state === 'stopped' && thread.stopped?.reason === 'archived') return 'threads.state.stoppedArchived'
  // stop_thread: stopped by the coordinator (its row and the Overview say why).
  if (state === 'stopped' && thread.stopped?.reason === 'coordinator') return 'threads.state.stoppedByCoordinator'
  if (state === 'stopped' && thread.stopped?.reason === 'rules') return 'threads.state.stoppedByRules'
  // Resolved by itself: it finished with nothing left to do, or sat idle for 7 days.
  if (state === 'resolved' && thread.resolvedBy === 'auto') return 'threads.state.resolvedAuto'
  return THREAD_STATE_LABEL_KEYS[state]
}

/** The values of that label. */
export function threadStateLabelValues(thread: Partial<Pick<ThreadRecord, 'machine' | 'heldBack'>>): Record<string, number> {
  return { ...(thread.machine?.line && { place: thread.machine.line.place }), ...(thread.heldBack && { count: thread.heldBack.atOnce }) }
}

/** The budget line of a card and a row: "$1.20 of $5.00". */
export function budgetLine(budget: Pick<ThreadBudget, 'usd' | 'spentUsd'>): string {
  return `${usd(budget.spentUsd ?? 0)} of ${usd(budget.usd)}`
}

/** Who a thread may write to with `message_project`, and why: the threads it waits for, and those that wait for it. */
export function messageLinks<T extends Pick<ThreadRecord, 'id' | 'title' | 'waitsFor' | 'resolvedAt'>>(
  sender: Pick<ThreadRecord, 'id' | 'waitsFor'>,
  threads: readonly T[],
): Array<{ thread: T; why: 'you_wait_for' | 'waits_for_you' }> {
  const out: Array<{ thread: T; why: 'you_wait_for' | 'waits_for_you' }> = []
  for (const th of threads) {
    if (th.id === sender.id || th.resolvedAt) continue
    if (sender.waitsFor.includes(th.id)) out.push({ thread: th, why: 'you_wait_for' })
    else if (th.waitsFor.includes(sender.id)) out.push({ thread: th, why: 'waits_for_you' })
  }
  return out
}

// ─── Message limits ────────────────────────────────────────────────────────

/** One message that went, as `message-limits.json` keeps it. */
export interface SentMessage {
  from: string
  to: string
  at: number
  /** It ran the recipient again. */
  ran?: boolean
  /** A short hash of its words, for "the same message a moment ago". */
  hash: string
}

/** A small string hash (FNV-1a), as 8 hex digits. */
export function messageHash(text: string): string {
  let h = 0x811c9dc5
  const norm = text.replace(/\s+/g, ' ').trim()
  for (let i = 0; i < norm.length; i++) {
    h ^= norm.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/** The log without what is older than an hour. */
export function recentMessages(log: readonly SentMessage[], now: number): SentMessage[] {
  return log.filter(m => now - m.at < HOUR_MS)
}

/**
 * What the limits say about a message from `from` to `to` now: `repeat` (the same words a moment
 * ago: not sent), `full` (10 this hour: not sent), else sent, and whether it may run a finished
 * recipient again (`mayRun`, 3 this hour).
 */
export function messageAllowance(log: readonly SentMessage[], from: string, to: string, text: string, now: number):
  | { verdict: 'repeat' }
  | { verdict: 'full' }
  | { verdict: 'send'; mayRun: boolean } {
  const recent = recentMessages(log, now).filter(m => m.from === from && m.to === to)
  const hash = messageHash(text)
  if (recent.some(m => m.hash === hash && now - m.at < MESSAGE_LIMITS.repeatMs)) return { verdict: 'repeat' }
  if (recent.length >= MESSAGE_LIMITS.perHour) return { verdict: 'full' }
  const runs = recent.filter(m => m.ran).length
  // Either way round: two threads cannot keep running each other.
  const back = recentMessages(log, now).filter(m => m.from === to && m.to === from && m.ran).length
  const mayRun = runs < MESSAGE_LIMITS.runsPerHour && back + runs < MESSAGE_LIMITS.runsPerHour * 2
  return { verdict: 'send', mayRun }
}

// ─── Budget ────────────────────────────────────────────────────────────────

export type ThreadBudget = NonNullable<ThreadRecord['budget']>

/** A budget as the person wrote it ("$5", "5 dollars", 5), in USD; undefined when it is not one. */
export function parseBudget(value: unknown): number | undefined {
  const text = typeof value === 'string' ? value.replace(/[$\s]|usd|dollars?/gi, '') : ''
  // A comma groups thousands ("1,250.50"); "1,50" may mean one and a half, so it is asked for again and never read as 150
  const written = /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(text) ? text.replace(/,/g, '') : text
  const n = typeof value === 'number' ? value : written ? Number(written) : NaN
  if (!Number.isFinite(n) || n > MAX_BUDGET_USD) return undefined
  // To the cent; under a dollar to a hundredth of one, as `usd` shows it. Rounded to the cent, a budget of $0.004 was
  // no budget at all
  const budget = n < 1 ? Math.round(n * 10_000) / 10_000 : Math.round(n * 100) / 100
  return budget > 0 ? budget : undefined
}

/** A new thread's budget. */
export function newBudget(usd: number): ThreadBudget {
  return { usd, base: usd, spentUsd: 0 }
}

/**
 * AUT-5: the budget of a thread that one more run of its task goes on in: what this run may cost comes on top of what the
 * thread spent, or of its whole budget while the run before it still works. Null: no limit, so none.
 */
export function continuedBudget(thread: Pick<ThreadRecord, 'budget' | 'running'>, runUsd: number | null, spentUsd: number): ThreadBudget | undefined {
  if (runUsd === null) return undefined
  const from = thread.running && thread.budget ? Math.max(thread.budget.usd, spentUsd) : spentUsd
  return { ...newBudget(Math.round((from + runUsd) * 10_000) / 10_000), base: runUsd, spentUsd: Math.round(spentUsd * 10_000) / 10_000, ...(thread.budget?.withoutPrice ? { withoutPrice: true } : {}) }
}

/** Whether the thread has spent its budget. */
export function budgetReached(budget: Pick<ThreadBudget, 'usd' | 'spentUsd'> | undefined): boolean {
  return !!budget && (budget.spentUsd ?? 0) >= budget.usd
}

/** USD as the card and the row say it: "$1.20". */
export function usd(amount: number): string {
  // Under a dollar, a part of a cent shows ("$0.0150"), so a small spend never reads as rounded.
  const partCent = Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-9
  const places = amount > 0 && amount < 1 && partCent ? 4 : 2
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: places, maximumFractionDigits: places })}`
}

/**
 * The budget after the person's **Approve**: as much again as it was given first. A thread is asked only when its step
 * ends, so it may have spent more than that already: then as much again counts from what it spent, or the approval would
 * buy nothing and the thread would ask again at once.
 */
export function approvedBudget(budget: ThreadBudget): ThreadBudget {
  const raised = budget.usd + budget.base
  const spent = budget.spentUsd ?? 0
  return { usd: Math.round((spent < raised ? raised : spent + budget.base) * 10_000) / 10_000, base: budget.base, ...(budget.spentUsd !== undefined ? { spentUsd: budget.spentUsd } : {}), ...(budget.withoutPrice ? { withoutPrice: true } : {}) }
}
