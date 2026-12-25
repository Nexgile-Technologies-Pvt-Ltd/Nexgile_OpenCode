/**
 * The states of an attempt and the only ways between them (GTW-3). The same table is a trigger in the database, so that
 * no other program and no hand can take another way.
 *
 * An attempt is one try of one action. `failed` means proven: nothing happened. A result that nobody can prove is
 * `unknown`, and an `unknown` never becomes `sent` again.
 */
export const ATTEMPT_STATES = ['claimed', 'sent', 'done', 'failed', 'unknown'] as const
export type AttemptState = (typeof ATTEMPT_STATES)[number]

/** From each state (null: there is no attempt yet) to the states that may follow it. */
export const ATTEMPT_WAYS: Readonly<Record<AttemptState | 'none', readonly AttemptState[]>> = {
  none: ['claimed'],
  claimed: ['sent'],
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
  /** The action sends its key to the business system (`key_sent_as`). */
  repeatable: boolean
  /** The first call. */
  sentAt: number
  /** Until then the caller may still be waiting for its answer: nobody else touches the attempt. */
  answerBy: number
  /** How often it was sent. */
  sends: number
  /** How long late answers may take, from the last call. */
  lateMs: number
  /** The last look that proved nothing, if there was one. */
  lookedAt: number | null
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

/** The pause before the second and the third call: a system that is in trouble gets a moment. */
export const REPEAT_PAUSE_MS = [1_000, 10_000] as const

/**
 * What may happen next with an attempt that was sent and has no proven result. A call without a key is never repeated:
 * the ledger looks at once (the action may be there already), waits for late answers, and looks a last time.
 */
export function nextMove(a: OpenAttempt, now: number): NextMove {
  if (now < a.answerBy) return { move: 'wait', until: a.answerBy }
  if (a.repeatable && a.sends < MOST_SENDS && now - a.sentAt < REPEAT_WITH_KEY_MS) {
    const repeatAt = a.answerBy + REPEAT_PAUSE_MS[a.sends - 1]!
    return now < repeatAt ? { move: 'wait', until: repeatAt } : { move: 'repeat' }
  }
  const lateUntil = a.answerBy + a.lateMs
  if (now >= lateUntil) return { move: 'look', last: true }
  if (a.lookedAt === null) return { move: 'look', last: false }
  return { move: 'wait', until: lateUntil }
}
