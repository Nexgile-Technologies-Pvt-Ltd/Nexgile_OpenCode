/**
 * The only ways between the states of an attempt (GTW-3). The same table is a trigger in the database, so that no other
 * program and no hand can take another way.
 *
 * An attempt is one try of one action. `failed` means proven: nothing happened. A result that nobody can prove is
 * `unknown`, and an `unknown` never becomes `sent` again. `claimed` to `failed` is a call that never left: a stop came
 * between, or the process that claimed it was gone.
 */
import type { AttemptState } from '../contracts/index.ts'

/** From each state (`none`: there is no attempt yet) to the states that may follow it. */
export const ATTEMPT_WAYS: Readonly<Record<AttemptState | 'none', readonly AttemptState[]>> = {
  none: ['claimed'],
  claimed: ['sent', 'failed'],
  sent: ['done', 'failed', 'unknown'],
  unknown: ['done', 'failed'],
  done: [],
  failed: [],
}

export const mayFollow = (from: AttemptState | null, to: AttemptState): boolean => ATTEMPT_WAYS[from ?? 'none'].includes(to)

/** What the reserved amount of an attempt becomes with its state: only a proven failure gives it back. */
export type ReservationState = 'reserved' | 'spent' | 'released'
export const reservationOf = (state: AttemptState): ReservationState => (state === 'done' ? 'spent' : state === 'failed' ? 'released' : 'reserved')

/** How long the ledger waits for a late answer when the action says nothing. */
export const LATE_ANSWER_MS = 5 * 60_000

/**
 * How long after the first call an attempt may be repeated with the same key by itself. Business systems forget keys,
 * many after a day; a repeat after that would be a second booking. Later, the ledger only looks.
 */
export const REPEAT_WITH_KEY_MS = 12 * 60 * 60_000

/** What has to be known of an attempt in `sent` to say what may be done with it. Times in epoch milliseconds. */
export interface OpenAttempt {
  /** The business system takes our key (`key_sent_as`). */
  keyIsSent: boolean
  /** The first call. */
  sentAt: number
  /** Until then the caller may still be waiting for its answer: nobody else touches the attempt. */
  answerBy: number
  /** How often it was sent. */
  sent: number
  /** How long late answers may take, from the last call. */
  lateMs: number
  /** The last look that proved nothing, if there was one. */
  lookedAt: number | null
  /** The system said that it did it. */
  isAnswered: boolean
}

export type NextMove =
  /** Somebody may still get the answer. */
  | { move: 'wait'; until: number }
  /** Send it again with the same key. */
  | { move: 'repeat' }
  /** Read the state of the business system; `last` says that no look follows, so its answer counts. */
  | { move: 'look'; last: boolean }

/** How often an attempt is sent at most by itself, the first call included. */
export const MOST_SENDS = 3

/**
 * How often one goes out that goes on each time where the last one ended, such as one that waits for a long job over there. Each of these calls knows what is done,
 * so they are not counted against a second booking; there is a bound so that a mistake cannot go round for ever.
 */
export const MOST_SENDS_THAT_GO_ON = 20

/** The pause before the second and the third call: a system that is in trouble gets a moment. */
export const REPEAT_PAUSE_MS = [1_000, 10_000] as const

/** The first pause between two looks. Each one after it is as long as all the time before. */
export const FIRST_LOOK_PAUSE_MS = 1_000

/** When the look after this one is, counted from the end of the call: after 1, 2, 4 seconds and so on, and at `lateMs`. */
export const nextLookAt = (answerBy: number, lateMs: number, lookedAt: number): number => Math.min(answerBy + lateMs, lookedAt + Math.max(FIRST_LOOK_PAUSE_MS, lookedAt - answerBy))

/**
 * What may happen next with an attempt that was sent and has no proven result. A call without a key is never repeated,
 * and neither is one that the system answered with yes: the ledger looks at once (the action may be there already), looks
 * again with growing pauses, and a last time when the time for late answers is over.
 */
export function nextMove(a: OpenAttempt, now: number): NextMove {
  if (now < a.answerBy) return { move: 'wait', until: a.answerBy }
  if (a.keyIsSent && !a.isAnswered && a.sent < MOST_SENDS && now - a.sentAt < REPEAT_WITH_KEY_MS) {
    const repeatAt = a.answerBy + REPEAT_PAUSE_MS[a.sent - 1]!
    return now < repeatAt ? { move: 'wait', until: repeatAt } : { move: 'repeat' }
  }
  const lateUntil = a.answerBy + a.lateMs
  if (now >= lateUntil) return { move: 'look', last: true }
  const lookAt = a.lookedAt === null ? now : nextLookAt(a.answerBy, a.lateMs, a.lookedAt)
  return now < lookAt ? { move: 'wait', until: lookAt } : { move: 'look', last: false }
}
