/**
 * What the look back at a chat (WIS-6, docs/cloud/look-back.md) needs and the chat's messages do not tell: how long a step ran, how long it waited for a person,
 * and what it cost. It is written on the messages (`Message.took`) while the look back is on, so it is saved in the same write as the chat's own totals.
 */
import type { Message, StepRecord } from '@nexgile/core/types'
import type { SessionEvent } from '@nexgile/shared/protocol'
import type { ManagedSession } from '../sessions/session-manager/managed-session'
import { sessionRuntimeHooks } from '../sessions/session-manager/runtime'

/** The desktop app has the look back always, a cloud workspace while `cloud.look_back` is on and the organisation did not switch it off. */
export const isLookBackOn = (): boolean => sessionRuntimeHooks.lookBack?.isOn() ?? true

/** When the asks of a chat waited for a person, in the turn that runs: `to` is missing while one still does. */
interface Wait {
  id: string
  from: number
  to?: number
  isRefused?: boolean
}
const waits = new WeakMap<ManagedSession, Wait[]>()

/** An event of a chat went out: a prompt or a question was shown or closed. */
export function noteWait(managed: ManagedSession | undefined, event: SessionEvent, now = Date.now()): void {
  if (!managed) return
  if (event.type === 'permission_request' || event.type === 'user_question_request' || event.type === 'elicitation_request') {
    const list = waits.get(managed) ?? []
    waits.set(managed, list)
    const id = event.request.requestId
    if (!list.some(wait => wait.id === id)) list.push({ id, from: now })
  } else if (event.type === 'permission_answered' || event.type === 'user_question_closed' || event.type === 'elicitation_closed') {
    const wait = waits.get(managed)?.find(({ id, to }) => id === event.requestId && to === undefined)
    if (wait) wait.to = now
  }
}

/** A person said no to a prompt. */
export function noteRefusal(managed: ManagedSession, requestId: string): void {
  const wait = waits.get(managed)?.find(({ id }) => id === requestId)
  if (wait) wait.isRefused = true
}

/** How much of a time was spent waiting for a person: two asks at once are one wait. */
function waitedIn(managed: ManagedSession, from: number, to: number): number {
  let waited = 0
  let at = from
  for (const wait of [...(waits.get(managed) ?? [])].sort((a, b) => a.from - b.from)) {
    const begin = Math.max(at, wait.from)
    const end = Math.min(to, wait.to ?? to)
    if (end <= begin) continue
    waited += end - begin
    at = end
  }
  return waited
}

/** A tool answered. `spentUsd`: what the turn has cost so far. */
export function noteStep(managed: ManagedSession, message: Message, spentUsd: number, now = Date.now()): void {
  if (!isLookBackOn()) return
  const ms = Math.max(0, now - message.timestamp)
  const waitedMs = waitedIn(managed, message.timestamp, now)
  const isRefused = !!message.isError && (waits.get(managed) ?? []).some(({ from, to, isRefused }) => isRefused && from >= message.timestamp && (to ?? now) <= now)
  message.took = { ...message.took, ms, spentUsd, ...(waitedMs > 0 ? { waitedMs } : {}), ...(isRefused ? { refused: true } : {}) }
}

/** A turn was counted: what it added to the chat's totals, on its last message. Two turns that end on one message are one. */
export function noteTurn(managed: ManagedSession, costUsd: number, toldUsd: number, now = Date.now()): void {
  waits.delete(managed)
  if (!isLookBackOn()) return
  const last = managed.messages.at(-1)
  if (!last) return
  const before = last.took?.elsewhere ? undefined : last.took?.turn
  last.took = {
    ...(last.took?.elsewhere ? {} : last.took),
    turn: { costUsd: (before?.costUsd ?? 0) + costUsd, toldUsd: (before?.toldUsd ?? 0) + toldUsd, endedAt: now },
  }
}

type Taken = { took?: StepRecord }

/** The messages that a branch takes along: what they took belongs to the chat that it was branched from. */
export const ofTheChatBefore = <M extends Taken>(messages: readonly M[]): M[] =>
  messages.map(message => (message.took || isLookBackOn() ? { ...message, took: { elsewhere: 'chat' as const } } : message))

/** The messages that a chat brings along from another place: how long they took stays, what they cost there is not in the totals here. */
export const ofAnotherPlace = <M extends Taken>(messages: readonly M[]): M[] =>
  messages.map(message => {
    if (!message.took) return message
    const { ms, waitedMs } = message.took
    return { ...message, took: { ...(ms === undefined ? {} : { ms }), ...(waitedMs === undefined ? {} : { waitedMs }), elsewhere: 'place' as const } }
  })
