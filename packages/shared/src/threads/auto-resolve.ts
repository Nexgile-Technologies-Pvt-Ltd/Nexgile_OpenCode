/**
 * Threads that resolve by themselves (as Claude's do): a thread whose work has ended leaves the
 * person nothing to do, so it does not wait for a click on **Resolve**.
 *
 * - **Finished with nothing left**: a thread that reports Finished and leaves nothing to review or
 *   answer (no change, no pull request or pushed branch, no file or screenshot delivered, no Done
 *   when line unmet or left unanswered, nothing the app found of its report (#343, #344), nothing
 *   it waits on, no message waiting for it, no open thread waiting for it)
 *   is resolved as soon as it reports. Whether it changed anything is the runner's to check (its worktree since its base); the
 *   rules here are what its record says.
 * - **Idle for 7 days**: a Finished thread (or one the coordinator stopped) with no pull request
 *   open and no activity for `AUTO_RESOLVE_IDLE_DAYS` is resolved too (the Coding Agent's D15).
 *
 * Both are the project's **Resolve threads by themselves** setting (on by default), are recorded
 * as `resolvedBy: 'auto'`, and never touch a thread that is working, waits on the person, is
 * pinned, or is an attempt the person compares. **Reopen**, or the person's message in the thread's
 * pane, brings any of them back.
 */

import { isQuietRun } from './scheduled-tasks.ts'
import { threadState } from './state.ts'
import { threadLineMet } from './verify.ts'
import type { ThreadRecord } from './types.ts'

/** Days with no activity after which an idle thread is resolved by itself. */
export const AUTO_RESOLVE_IDLE_DAYS = 7
const DAY_MS = 24 * 60 * 60_000

/** Whether a thread has a pull request still open (or a draft), in its own folder or another of its repositories. */
function hasOpenPr(thread: Pick<ThreadRecord, 'pr' | 'repos'>): boolean {
  const open = (state: string | undefined) => state === 'open' || state === 'draft'
  return open(thread.pr?.state) || !!thread.repos?.some(repo => open(repo.pr?.state))
}

/** What every thread the app resolves by itself must be: not working, not waiting on the person, not kept on purpose. */
function mayResolveByItself(thread: ThreadRecord): boolean {
  if (thread.resolvedAt || thread.running || thread.movedToFolderAt) return false
  // Pinned by the person, or an attempt they compare and keep one of: theirs to resolve.
  if (thread.pinned || thread.attempt) return false
  if (thread.pendingNotes?.length || thread.inbox?.length) return false
  return true
}

/**
 * Whether a thread that just reported Finished leaves the person nothing to review or answer, as
 * far as its record shows (the runner still checks that its worktree holds no change). A scheduled
 * run is left to the 7-day rule: a task that runs inside one thread keeps adding to it, and what the
 * others tell is for the person to read. Only a run with a thread of its own that found nothing new
 * is not: a task of the night would keep seven threads with their folders, one of each ten minutes a thousand.
 */
export function finishedWithNothingLeft(thread: ThreadRecord, threads: readonly Pick<ThreadRecord, 'waitsFor' | 'resolvedAt'>[] = []): boolean {
  if (!mayResolveByItself(thread) || (thread.scheduled && !isQuietRun(thread))) return false
  // Threads still wait for it (they start from it, and it and they may write to each other): it
  // stays open while they go on; the 7-day rule takes it later.
  if (threads.some(other => !other.resolvedAt && other.waitsFor.includes(thread.id))) return false
  if (threadState(thread) !== 'finished') return false
  const report = thread.lastReport?.report
  if (!report || report.outcome !== 'finished') return false
  if (report.waitsOn?.trim()) return false
  if (report.doneWhen.some(line => !line.met)) return false
  // #344: a line of the thread's own its report never answered is not met either.
  if (thread.doneWhen.some((_, index) => threadLineMet(thread, index) !== true)) return false
  // #343, #344: the app found the report short of done (no report, no change): the person looks.
  if (report.appChecks?.length) return false
  if (report.delivered?.length || report.screenshots?.length || report.recordings?.length || report.artifacts?.length) return false
  // A check that found it short of its lines: the person decides.
  if (thread.verification && thread.verification.state !== 'passed') return false
  if (thread.secondOpinion?.findings?.length) return false
  // Its branch is out there, or a pull request was opened from it: the person reviews it.
  if (thread.pr || thread.pushed || thread.landsOn?.commit || thread.repos?.some(repo => repo.pr || repo.pushed)) return false
  return true
}

/** When a thread was last active (its creation, for one never active). */
export function idleSince(thread: Pick<ThreadRecord, 'lastActivityAt' | 'createdAt'>): number {
  const at = Date.parse(thread.lastActivityAt ?? thread.createdAt)
  return Number.isFinite(at) ? at : Date.parse(thread.createdAt)
}

/**
 * Whether a thread is idle long enough to be resolved by itself: Finished, or stopped by the
 * coordinator (nothing asked of the person), with no pull request open, and no activity for
 * `AUTO_RESOLVE_IDLE_DAYS`.
 */
export function idleLongEnough(thread: ThreadRecord, now: number): boolean {
  if (!mayResolveByItself(thread) || hasOpenPr(thread)) return false
  const state = threadState(thread)
  const idle = state === 'finished' || (state === 'stopped' && thread.stopped?.reason === 'coordinator')
  if (!idle) return false
  return now - idleSince(thread) >= AUTO_RESOLVE_IDLE_DAYS * DAY_MS
}
