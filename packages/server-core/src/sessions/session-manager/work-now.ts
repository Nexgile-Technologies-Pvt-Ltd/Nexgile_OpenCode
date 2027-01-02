/**
 * What works in the chats now beside their turns, for a host that stops when nothing does (the cloud runner's activity tracker): a turn that only waits for somebody is no
 * work, and an agent that goes on in the background after the turn of its chat is.
 */
import type { SessionManager } from '../SessionManager'
import { waitedSubtasksOf } from './delegation'
import { waitedForOf } from './unfinished-turn'

export interface WorkNow {
  /** Turns that run and only wait for somebody: for an approval, an answer or a form, their own or that of a sub-task they wait for. */
  waiting: number
  /** Agents and workflows that go on in the background of chats without a turn. */
  backgroundAgents: number
}

export function workNow(this: SessionManager): WorkNow {
  const asked = new Set<string>()
  for (const pending of [this.pendingPermissionRequests, this.pendingComputerUsePrompts, this.pendingUserQuestions, this.pendingMcpElicitations]) {
    for (const { sessionId } of pending.values()) asked.add(sessionId)
  }
  let waiting = 0
  let backgroundAgents = 0
  for (const managed of this.sessions.values()) {
    if (managed.far) continue
    if (!managed.isProcessing) backgroundAgents += this.countRunningBackgroundWork(managed)
    else if (asked.size > 0 && (asked.has(managed.id) || waitedSubtasksOf(managed.id).some(({ sessionId }) => asked.has(sessionId)))) waiting++
  }
  return { waiting, backgroundAgents }
}

/** At the stop of the app or its workspace: a turn that waits for somebody keeps with it what it asked, for whoever opens the chat later. */
export function noteWaitingTurns(this: SessionManager): void {
  for (const managed of this.sessions.values()) {
    if (!managed.isProcessing || !managed.turnInFlight) continue
    const ids = [managed.id, ...waitedSubtasksOf(managed.id).map(({ sessionId }) => sessionId)]
    const waitedFor = ids.map(id => waitedForOf(this.pendingSessionInputs(id))).find(one => one !== undefined)
    if (!waitedFor) continue
    managed.turnInFlight = { ...managed.turnInFlight, waitedFor }
    this.persistSession(managed)
  }
}
