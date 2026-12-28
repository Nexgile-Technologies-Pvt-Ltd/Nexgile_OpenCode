/** What is kept about the tasks that other agents have taken from us, so that a run finds its task again after days and after a restart of this program. Never what was said: that is asked for again. */
import type { A2aBinding, A2aVersion, CardAddress } from '@nexgile/agent-spec/a2a'

/**
 * - `sending`: a text of ours is on its way, and nobody knows yet whether it arrived
 * - `at_work`: the other agent works on it
 * - `asks`: it wants to know something first
 * - `over`: it is done, or it will not do it
 */
export type TalkState = 'sending' | 'at_work' | 'asks' | 'over'

export interface TalkAddress extends Pick<CardAddress, 'url' | 'tenant'> {
  binding: A2aBinding
  version: A2aVersion
}

export interface Talk {
  id: string
  connection: string
  skill: string
  /** The name on the card. */
  agent: string
  runId: string
  /** What waits for it: `workOf` a read, or the number of an attempt. */
  work: string
  state: TalkState
  /** Which of our texts was the last one: 1 is the first. */
  turn: number
  messageId: string
  taskId: string | null
  contextId: string | null
  address: TalkAddress
  /** After this the task is given up. */
  endsAt: Date
  /** We do not wait for it any more: it took too long, or its run is over. */
  isGivenUp: boolean
}
export type NewTalk = Pick<Talk, 'id' | 'connection' | 'skill' | 'agent' | 'runId' | 'work' | 'messageId' | 'address' | 'endsAt'> & {
  /** By which a call of the other agent is known. Null: it does not call. */
  callBackDigest: string | null
  isWrite: boolean
}

/** For what a run waits: another text of ours in the same talk is waited for anew. Also the number of a question, for whoever answers it. */
export const waitOf = ({ id, turn }: Pick<Talk, 'id' | 'turn'>): string => `${id}.${turn}`
export function talkOf(wait: string): { id: string; turn: number } | null {
  const [, id, turn] = /^([\w-]{1,100})\.(\d{1,4})$/.exec(wait) ?? []
  return id === undefined ? null : { id, turn: Number(turn) }
}

export interface TalkBook {
  /** The talk that this work has begun, or null. */
  ofWork(areaId: string, work: string): Promise<Talk | null>
  /** Before the first text leaves. When another copy of this program was faster, its talk comes back. */
  begin(areaId: string, talk: NewTalk): Promise<{ talk: Talk; isNew: boolean }>
  /** Before an answer to a question leaves, for the talk of this run that waits for it. From then on it belongs to `work`. Null: no question of this number is open. */
  answer(areaId: string, wait: string, by: { runId: string; work: string; messageId: string }): Promise<Talk | null>
  /** What came of the last text. A talk that has gone on meanwhile is not changed. `lookInMs`: for `at_work`, when to look next. */
  became(areaId: string, talk: Pick<Talk, 'id' | 'turn'>, now: { state: Exclude<TalkState, 'sending'>; taskId: string | null; contextId: string | null; lookInMs?: number }): Promise<void>
  /** The first text has not arrived, or its answer is lost and nothing can come of it any more: the work can begin anew. */
  forget(areaId: string, id: string): Promise<void>
  /** Counts one more text to this connection. Null: it may go. Else for how long there is no place for it. */
  mayTell(areaId: string, connection: string, aMinute: number): Promise<number | null>
}
