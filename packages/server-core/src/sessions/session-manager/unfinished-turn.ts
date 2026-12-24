/**
 * A turn that never ended, because Nexgile or the cloud workspace it runs in stopped while the agent worked.
 *
 * The session's file says while a turn is under way (`turnInFlight`: when it began, and which process runs it). A start
 * that still finds it, with that process gone, knows the turn was cut off: the chat then says so under what the agent
 * got to, and the model learns it with the person's next message. Without this the chat just ended after the last
 * command, as if the agent had nothing more to say.
 *
 * Threads and their coordinators have their own words for it (`threads/`: a thread is resumed, the project chat says that
 * the coordinator was cut off and offers Retry), and nobody reads a hidden session, so neither gets the note.
 */
import { isSandboxForced } from '@nexgile/shared/sandbox/settings'
import { generateMessageId } from '@nexgile/shared/protocol'
import type { Message } from '@nexgile/core/types'
import type { ManagedSession } from './managed-session'
import { translated } from './project-usage'
import { sessionLog } from './runtime'

export const UNFINISHED_TURN_NOTICE = 'This answer is not finished: Nexgile stopped while the agent was working. Send a message to continue from here.'
export const UNFINISHED_TURN_NOTICE_CLOUD = 'This answer is not finished: the workspace stopped while the agent was working. Send a message to continue from here.'

/** What the model is told with the next message (in <system-reminder> tags, not part of the stored message). */
export const UNFINISHED_TURN_REMINDER = 'Your previous turn was cut off because the application stopped, not by the user: its answer is incomplete, and a command that was running then did not finish. If the new message asks you to go on, first check what was already done.'

export interface TurnInFlight {
  /** When the turn began (ms). */
  startedAt: number
  /** The process that runs it. */
  pid: number
}

function processRuns(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Whether what a stored process id ran has ended with it, asked by a process that does not run it itself. */
export function processIsGone(pid: number, runs: (pid: number) => boolean = processRuns): boolean {
  // A cloud runner's process has the same id after every start, so its own id says nothing
  return pid === process.pid || !runs(pid)
}

/** Whether the stored turn was cut off: this process does not run it, and no other one can. */
export function turnWasCutOff(managed: Pick<ManagedSession, 'turnInFlight' | 'isProcessing'>, runs: (pid: number) => boolean = processRuns): boolean {
  const turn = managed.turnInFlight
  if (!turn || managed.isProcessing) return false
  return processIsGone(turn.pid, runs)
}

/**
 * Called once a session's messages are read from disk: adds the note to a chat whose turn was cut off. True when the
 * session changed and must be written again.
 */
export function noteUnfinishedTurn(managed: ManagedSession, now: () => number): boolean {
  if (!turnWasCutOff(managed)) return false
  managed.turnInFlight = undefined
  managed.cutOffByStop = true
  sessionLog.info(`Session ${managed.id}: its last turn was cut off when the process that ran it stopped`)
  if (managed.hidden || managed.modeLocked) return true
  const text = isSandboxForced()
    ? translated('chat.unfinishedTurn.cloud', UNFINISHED_TURN_NOTICE_CLOUD)
    : translated('chat.unfinishedTurn.app', UNFINISHED_TURN_NOTICE)
  const notice: Message = { id: generateMessageId(), role: 'info', content: text, timestamp: now(), infoLevel: 'warning' }
  // Before messages that were waiting for the turn to end: they are sent next
  const waiting = managed.messages.findIndex(m => m.role === 'user' && m.isQueued === true)
  if (waiting < 0) managed.messages.push(notice)
  else managed.messages.splice(waiting, 0, notice)
  return true
}
