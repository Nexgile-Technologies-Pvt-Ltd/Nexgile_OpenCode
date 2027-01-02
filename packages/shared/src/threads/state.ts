/**
 * A thread's state, derived by one pure function so the card, the Threads tab, the Overview and
 * the coordinator agree (THR-01; the states are THR-04's): Working, Queued, Needs you, Finished,
 * Blocked, Failed, Stopped, Resolved.
 *
 * Browser-safe.
 */

import { waitsForMachine } from './machines.ts'
import type { ProjectChatEntry, ThreadRecord, ThreadReport } from './types.ts'

export const THREAD_STATES = [
  'working',
  'queued',
  'needs_you',
  'finished',
  'blocked',
  'failed',
  'stopped',
  'resolved',
] as const
export type ThreadState = (typeof THREAD_STATES)[number]

/** The i18n key of each state's label. */
export const THREAD_STATE_LABEL_KEYS: Record<ThreadState, string> = {
  working: 'threads.state.working',
  queued: 'threads.state.queued',
  needs_you: 'threads.state.needsYou',
  finished: 'threads.state.finished',
  blocked: 'threads.state.blocked',
  failed: 'threads.state.failed',
  stopped: 'threads.state.stopped',
  resolved: 'threads.state.resolved',
}

/**
 * THR-22: the question its latest report is blocked on, until it was told something or ran again: an answered question
 * does not come back when that turn ends without a report of its own (it asked for a folder, say).
 */
export function openThreadQuestion(thread: Pick<ThreadRecord, 'lastReport'> & Partial<Pick<ThreadRecord, 'personSaid' | 'turnStart'>>): NonNullable<ThreadReport['question']> | undefined {
  const last = thread.lastReport
  if (last?.report.outcome !== 'blocked') return undefined
  const since = [thread.personSaid?.at(-1)?.at, thread.turnStart?.at]
  return since.some(at => !!at && at > last.at) ? undefined : last.report.question
}

/**
 * The state of a thread:
 * - Resolved once resolved, whatever came before;
 * - Needs you while it waits on the person (it does not take a place among Threads at once), or
 *   while its worktree's failed setup waits on Retry setup or Start anyway (THR-05), at its budget
 *   (THR-10), or while a thread it waits for failed and it has not started (THR-10), and after a stop
 *   of the app or its workspace in the middle of that wait;
 * - Working while its turn runs;
 * - Stopped when it stopped without a report (cleared when it works again);
 * - its report's outcome (Finished, Blocked, Failed, Stopped) once it reported;
 * - Queued while it waits for a place (no session yet);
 * - else Working (started, its first turn about to run).
 */
export function threadState(thread: Pick<ThreadRecord, 'resolvedAt' | 'needsYou' | 'running' | 'stopped' | 'lastReport' | 'sessionId' | 'setup'> & Partial<Pick<ThreadRecord, 'budget' | 'waitFailed' | 'folderRequest' | 'personSaid' | 'turnStart'>>): ThreadState {
  if (thread.resolvedAt) return 'resolved'
  if (thread.needsYou) return 'needs_you'
  // THR-13: it asked for another folder and waits on the person's answer (once its turn ended).
  if (thread.folderRequest && !thread.running) return 'needs_you'
  // THR-10: at its budget it waits on Approve / Deny; a thread it waits for failed or was stopped.
  if (thread.budget?.ask) return 'needs_you'
  if (thread.waitFailed && !thread.sessionId) return 'needs_you'
  // THR-05: its worktree's setup failed or ran too long: it waits on Retry setup or Start anyway.
  if (thread.setup?.state === 'failed' || thread.setup?.state === 'timed_out') return 'needs_you'
  if (thread.running) return 'working'
  if (thread.stopped) return thread.stopped.waited ? 'needs_you' : 'stopped'
  // THR-22: it put a question to the person and waits on their answer.
  if (openThreadQuestion(thread)) return 'needs_you'
  if (thread.lastReport) return thread.lastReport.report.outcome
  if (!thread.sessionId) return 'queued'
  return 'working'
}

/** Whether a thread waits for money, because a budget is used up (CTL-1): Working, but nothing of it runs until the next day, week or month. */
export function waitsForBudget(thread: Partial<Pick<ThreadRecord, 'retry' | 'running' | 'resolvedAt'>>): boolean {
  return !!thread.running && !thread.resolvedAt && thread.retry?.kind === 'budget'
}

/** Whether a thread waits because its provider takes no request (#2305): it keeps its place, and the others of the project would fare no better. */
export function waitsForProvider(thread: Partial<Pick<ThreadRecord, 'retry' | 'running' | 'resolvedAt'>>): boolean {
  return !!thread.running && !thread.resolvedAt && thread.retry?.kind === 'provider_limit'
}

/** Whether somebody has to repair a key or an account before it goes on. */
export function waitsForRepair(thread: Partial<Pick<ThreadRecord, 'retry' | 'running' | 'resolvedAt'>>): boolean {
  return waitsForProvider(thread) && thread.retry?.trouble === 'account'
}

/** Whether a thread takes one of the project's places (Threads at once): working, not waiting on the person nor for money. */
export function takesPlace(thread: Parameters<typeof threadState>[0] & Partial<Pick<ThreadRecord, 'retry' | 'machine'>>): boolean {
  const state = threadState(thread)
  // MCH-2: one that was given a machine of its own has its place, although the machine has not started
  return (state === 'working' && !waitsForBudget(thread)) || (state === 'queued' && waitsForMachine(thread))
}

/** What whoever waits for a thread outside its workspace hears: one that a set of rules stopped (CTL-6) goes on by itself, as a Queued one. */
export function stateToTell(thread: Parameters<typeof threadState>[0] & Partial<Pick<ThreadRecord, 'heldBack'>>): ThreadState {
  const state = threadState(thread)
  return state === 'stopped' && thread.stopped?.reason === 'rules' && thread.heldBack ? 'queued' : state
}

/** How many threads are in each state. */
export function countThreadStates(threads: ReadonlyArray<Parameters<typeof threadState>[0]>): Record<ThreadState, number> {
  const counts = Object.fromEntries(THREAD_STATES.map(s => [s, 0])) as Record<ThreadState, number>
  for (const thread of threads) counts[threadState(thread)]++
  return counts
}

/** One part of a project's row line on the Projects page (THR-02): `threads.line.<key>`, with a count where it has one. */
export type ProjectLinePart =
  | { key: 'working' | 'needsYou' | 'idle'; count: number }
  | { key: 'noThreads' | 'allResolved' | 'paused' }

/** What a project row says about its threads (THR-02): how many in each group of its line. */
export interface ProjectThreadsSummary {
  /** Working, Queued included. */
  working: number
  /** Waiting on the person: Needs you, Blocked, Failed, and Stopped unless the coordinator stopped it. */
  needsYou: number
  /** Finished, with nothing waiting (a thread the coordinator stopped too). */
  idle: number
  /** Every thread, resolved ones included. */
  total: number
  /** Its `threads.json` cannot be read: the row says so, and the page still opens. */
  unreadable?: boolean
  /** THR-24: the project is paused (Threads: Pause): its row says Paused first. */
  paused?: boolean
}

/**
 * The groups of a project's row line, as the Coding Agent's project list counts them: a Stopped
 * thread waits on the person (to run it again), unless the coordinator stopped it, which asks
 * nothing of them; Resolved threads are not counted.
 */
export function summarizeProjectThreads(
  threads: ReadonlyArray<Parameters<typeof threadState>[0] & Pick<ThreadRecord, 'stopped'>>,
): ProjectThreadsSummary {
  const summary: ProjectThreadsSummary = { working: 0, needsYou: 0, idle: 0, total: threads.length }
  for (const thread of threads) {
    switch (threadState(thread)) {
      case 'working':
      case 'queued':
        summary.working++
        break
      case 'needs_you':
      case 'blocked':
      case 'failed':
        summary.needsYou++
        break
      case 'stopped':
        if (thread.stopped?.reason === 'coordinator' || thread.stopped?.reason === 'rewound') summary.idle++
        else summary.needsYou++
        break
      case 'finished':
        summary.idle++
        break
      case 'resolved':
        break
    }
  }
  return summary
}

/**
 * The project's one line, "2 working · 1 needs you · 3 idle" in that order, a group with no
 * thread left out; "No threads yet" when none was started, "All threads resolved" when every
 * one is done.
 */
export function projectLineParts(summary: ProjectThreadsSummary): ProjectLinePart[] {
  const parts: ProjectLinePart[] = []
  if (summary.paused) parts.push({ key: 'paused' })
  if (summary.working) parts.push({ key: 'working', count: summary.working })
  if (summary.needsYou) parts.push({ key: 'needsYou', count: summary.needsYou })
  if (summary.idle) parts.push({ key: 'idle', count: summary.idle })
  if (parts.length === (summary.paused ? 1 : 0)) parts.push({ key: summary.total === 0 ? 'noThreads' : 'allResolved' })
  return parts
}

/** The entry an entry sits under in the chat: the message it answers, or its thread's card. */
function chatParentKey(entry: ProjectChatEntry): string | undefined {
  switch (entry.kind) {
    case 'coordinator_message':
    case 'thread_card':
    // THR-08: Suggested threads and a plan sit under the message they answer; a decision under its card.
    case 'suggested_threads':
    case 'plan_card':
    // THR-03: a Project instructions or folder card sits under the message that asked for it.
    case 'instructions_card':
    case 'folder_removal_card':
    // THR-17: an attempts card sits under the message that asked for the attempts.
    case 'attempts_card':
    // THR-24: Setup recommendations sit under the message they answer.
    case 'setup_card':
      return entry.replyTo
    case 'decision':
      return entry.cardId
    case 'thread_report':
    case 'pr_card':
      return `card:${entry.threadId}`
    // THR-10: a message between threads sits under its sender's card.
    case 'thread_message':
      // The coordinator's follow-up (message_thread) sits under the card of the thread it went to.
      return entry.from === 'coordinator' ? `card:${entry.to}` : `card:${entry.from}`
    case 'event':
      // A reply that was stopped, failed or waited for money sits under its message like the reply that comes after an edit, Retry or a larger budget.
      if (entry.event === 'coordinator_stopped' || entry.event === 'coordinator_failed' || entry.event === 'budget_end') return entry.replyTo
      // THR-07: What went wrong? is offered under the thread's card, after its report.
      // THR-16: what the PR watcher saw goes under the thread's card too.
      // THR-17: Keep this one goes under the kept attempt's card.
      // THR-10: two threads that keep messaging each other: under the card of the one that wrote last. THR-24: a thread's idle notice goes under its card too.
      // HND-02: "Started from NEX-12 for Dana" goes under the card of the thread a work item run started.
      return (entry.event === 'insights_offer' || entry.event === 'pr_watch' || entry.event === 'messaging_loop' || entry.event === 'idle_wake' || entry.event === 'attempt_kept' || entry.event === 'folder_answer' || entry.event === 'work_item_run') && entry.threadId ? `card:${entry.threadId}` : undefined
    default:
      return undefined
  }
}

/**
 * THR-12: a thread's reports written after the message it was rewound to leave its card: a report
 * is dropped when a later `rewound` event of its thread goes back to a message at or before it,
 * unless that rewind was undone (Undo rewind puts the report back).
 */
export function withoutRewoundReports(entries: readonly ProjectChatEntry[]): ProjectChatEntry[] {
  const rewinds: { threadId: string; to: string; at: string }[] = []
  // An undone rewind (`rewind_undone`, `detail`: when the rewind was) takes nothing back.
  const undone = new Set<string>()
  for (const e of entries) {
    if (e.kind === 'event' && e.event === 'rewind_undone' && e.threadId && e.detail) undone.add(`${e.threadId}@${e.detail}`)
  }
  for (const e of entries) {
    if (e.kind === 'event' && e.event === 'rewound' && e.threadId && e.detail && !undone.has(`${e.threadId}@${e.at}`)) rewinds.push({ threadId: e.threadId, to: e.detail, at: e.at })
  }
  if (rewinds.length === 0) return [...entries]
  return entries.filter(entry => entry.kind !== 'thread_report'
    || !rewinds.some(r => r.threadId === entry.threadId && r.to <= entry.at && entry.at < r.at))
}

/**
 * The project chat in the order it is shown (THR-03): each answer and each thread card under the
 * person's message it answers, each thread's report under its card, the rest as written. An
 * entry whose message or card is not in the chat stays where it was written. Reports a rewind
 * took back are left out (THR-12).
 */
export function orderProjectChat(input: readonly ProjectChatEntry[]): ProjectChatEntry[] {
  const entries = withoutRewoundReports(input)
  const keyOf = (entry: ProjectChatEntry) => (entry.kind === 'thread_card' ? `card:${entry.threadId}` : entry.id)
  const present = new Set(entries.map(keyOf))
  const children = new Map<string, ProjectChatEntry[]>()
  const roots: ProjectChatEntry[] = []
  // The top-level entry each entry is shown under, and the latest one so far
  const groupOf = new Map<string, string>()
  let lastGroup: string | undefined
  for (const entry of entries) {
    let parent = chatParentKey(entry)
    // What the coordinator wrote about a thread's report or message goes after it, under the thread's
    // card, while that card's group is still the latest; once the person has written again it stays
    // at the end, where it is seen. At the end, "Logic and interface start next" read as news after
    // every thread had reported.
    if (!parent && entry.kind === 'coordinator_message' && entry.aboutThread) {
      const card = `card:${entry.aboutThread}`
      if (lastGroup !== undefined && groupOf.get(card) === lastGroup) parent = card
    }
    if (parent && parent !== keyOf(entry) && present.has(parent)) {
      const list = children.get(parent) ?? []
      list.push(entry)
      children.set(parent, list)
      groupOf.set(keyOf(entry), groupOf.get(parent) ?? parent)
    } else {
      roots.push(entry)
      groupOf.set(keyOf(entry), keyOf(entry))
      lastGroup = keyOf(entry)
    }
  }
  const out: ProjectChatEntry[] = []
  const seen = new Set<string>()
  // A reply, or the line that says it was stopped or failed
  const isReply = (kid: ProjectChatEntry) => kid.kind === 'coordinator_message' || kid.kind === 'event'
  const visit = (entry: ProjectChatEntry) => {
    if (seen.has(entry.id)) return
    seen.add(entry.id)
    out.push(entry)
    const kids = children.get(keyOf(entry)) ?? []
    // As Claude Code shows a turn: under the person's message the coordinator's words come first, then
    // the threads and cards it started. A card is written when its tool runs and the words when the
    // turn ends, so the words showed under the thread card (found comparing the two apps).
    const ordered = entry.kind === 'user_message'
      ? [...kids.filter(isReply), ...kids.filter(kid => !isReply(kid))]
      : kids
    for (const child of ordered) visit(child)
  }
  for (const entry of roots) visit(entry)
  // A cycle (never written by the app) leaves entries unvisited: show them as written.
  for (const entry of entries) if (!seen.has(entry.id)) out.push(entry)
  return out
}
