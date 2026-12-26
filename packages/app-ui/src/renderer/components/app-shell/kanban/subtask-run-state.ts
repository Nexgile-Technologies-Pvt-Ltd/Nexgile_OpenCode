import type { SessionMeta } from '@/atoms/sessions'
import type { SessionStatus } from '@/config/session-status-config'
import type { SubtaskRunState } from './types'

/**
 * Subtask run-state from the child session. A closed status wins (done), then an
 * in-flight turn (running). A subtask that has exchanged at least one message has
 * been dispatched — in the create-then-run flow these are one-shot, so a finished
 * turn reads as done, one that ended with an error as failed. A created-but-never-run
 * child (no messages) is pending, and so is one whose turn a person stopped: that is
 * exactly what the tile's Play button dispatches. `lastMessageAt` can't
 * carry this distinction: the server stamps it at creation time as a sort key.
 */
export function deriveRunState(child: SessionMeta, statusesById: Map<string, SessionStatus>): SubtaskRunState {
  if (statusesById.get(child.sessionStatus ?? '')?.category === 'closed') return 'done'
  // The Conductor marks a failed node 'needs-review' (there is no 'failed' session
  // status), so within a task that reads as a failed subtask on the board. v1 heuristic;
  // the precise source is the run-log node-state (P1 inspector wires the live run snapshot).
  if (child.sessionStatus === 'needs-review') return 'failed'
  if (child.isProcessing) return 'running'
  // A step of a run that was stopped: the Conductor gave it back to To do, whatever it had said by then
  if (child.taskRunId && child.sessionStatus === 'todo') return 'pending'
  if (!child.messageCount || child.lastTurnStopped) return 'pending'
  return child.lastMessageRole === 'error' ? 'failed' : 'done'
}

/** How far a task's run is, from its sub-sessions; null while none of them works (before a run, and after it). */
export function runProgress(
  children: readonly SessionMeta[],
  statusesById: Map<string, SessionStatus>,
  total: number,
): { done: number; inProgress: number; queued: number; total: number } | null {
  const states = children.map(child => deriveRunState(child, statusesById))
  const inProgress = states.filter(state => state === 'running').length
  if (inProgress === 0) return null
  const done = states.filter(state => state === 'done').length
  const all = Math.max(total, children.length)
  return { done, inProgress, queued: all - done - inProgress, total: all }
}

/** What the last run of a task came to, once none of its sub-sessions works any more; null before a first run. */
export function runResult(
  children: readonly SessionMeta[],
  statusesById: Map<string, SessionStatus>,
  total: number,
): { done: number; total: number } | null {
  const states = children.map(child => deriveRunState(child, statusesById))
  if (states.includes('running') || !states.some(state => state !== 'pending')) return null
  return { done: states.filter(state => state === 'done').length, total: Math.max(total, children.length) }
}
