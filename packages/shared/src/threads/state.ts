/**
 * A thread's state, derived by one pure function so the card, the Threads tab, the Overview and
 * the coordinator agree (THR-01; the states are THR-04's): Working, Queued, Needs you, Finished,
 * Blocked, Failed, Stopped, Resolved.
 *
 * Browser-safe.
 */

import type { ThreadRecord } from './types.ts'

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
 * The state of a thread:
 * - Resolved once resolved, whatever came before;
 * - Needs you while it waits on the person (it does not take a place among Threads at once);
 * - Working while its turn runs;
 * - Stopped when it stopped without a report (cleared when it works again);
 * - its report's outcome (Finished, Blocked, Failed, Stopped) once it reported;
 * - Queued while it waits for a place (no session yet);
 * - else Working (started, its first turn about to run).
 */
export function threadState(thread: Pick<ThreadRecord, 'resolvedAt' | 'needsYou' | 'running' | 'stopped' | 'lastReport' | 'sessionId'>): ThreadState {
  if (thread.resolvedAt) return 'resolved'
  if (thread.needsYou) return 'needs_you'
  if (thread.running) return 'working'
  if (thread.stopped) return 'stopped'
  if (thread.lastReport) return thread.lastReport.report.outcome
  if (!thread.sessionId) return 'queued'
  return 'working'
}

/** Whether a thread takes one of the project's places (Threads at once): working, not waiting on the person. */
export function takesPlace(thread: Parameters<typeof threadState>[0]): boolean {
  return threadState(thread) === 'working'
}

/** How many threads are in each state. */
export function countThreadStates(threads: ReadonlyArray<Parameters<typeof threadState>[0]>): Record<ThreadState, number> {
  const counts = Object.fromEntries(THREAD_STATES.map(s => [s, 0])) as Record<ThreadState, number>
  for (const thread of threads) counts[threadState(thread)]++
  return counts
}
