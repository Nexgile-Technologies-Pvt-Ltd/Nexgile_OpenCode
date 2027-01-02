import type { Decimal, Json, JsonObject, Time } from './json.ts'
import type { Actor, Problem, RunScope } from './scope.ts'

/**
 * `claimed`: the key is ours, and nothing left yet. `sent`: the call may have left. `unknown`: nobody can say whether it happened.
 *
 * The only ways: (nothing) to `claimed`; `claimed` to `sent`, or to `failed` when the call never left; `sent` to `done`, `failed` or
 * `unknown`; `unknown` to `done` or `failed`.
 */
export const ATTEMPT_STATES = ['claimed', 'sent', 'done', 'failed', 'unknown'] as const
export type AttemptState = (typeof ATTEMPT_STATES)[number]

/** One action that was tried, and what is known about it. */
export interface Attempt {
  attemptId: string
  scope: RunScope
  requestKey: string
  actionId: string
  /** The values of the key fields of the package, in their order. */
  key: string[]
  state: AttemptState
  /** How often the call was sent. More than 1 only for a system that takes our key. */
  sent: number
  /** The answer, when `state` is `done`. */
  output: Json
  /** Why, when `state` is `failed` or `unknown`. */
  problem: Problem | null
  /** Who said how an unknown attempt ended; null as long as nobody had to. */
  settledBy: { actor: Actor; saw: string } | null
  claimedAt: Time
  changedAt: Time
}

/** What an action takes from a limit. A limit counts what was reserved and what was confirmed in one window of time. */
export interface LimitUse {
  /** Names the counter within the area: the limit and whose it is, for example `refund-per-day/agent:reader`. */
  counter: string
  /** 0 or more. A negative amount is refused as `bad_amount`. */
  amount: Decimal
  /** Three letters, or null for a limit that counts something else. Another currency than the counter's is refused: nothing is converted. */
  currency: string | null
  max: Decimal
  per: 'hour' | 'day' | 'week' | 'month' | 'case'
  /** The time zone of the area, in which the window begins and ends, for example `Europe/Berlin`. */
  timeZone: string
}

/** What an action that goes out without a yes is added up with (`approval.in_parts` of the package). */
export interface PartUse {
  /** Whose sum it is: the name of the sum, and the values that say for whom it is. Only a digest of it is kept. */
  belongs: readonly string[]
  /** 0 or more. */
  amount: Decimal
  /** Null: it counts something else than money. Another currency has a sum of its own, and nothing is converted. */
  currency: string | null
  /** A person is asked when it is more than this, with what went out before and without a yes. */
  over: Decimal
  withinMs: number
}
/** What of it went out before without a yes: how much, in how many actions, and when the first of them was. */
export interface PartsBefore {
  sum: Decimal
  count: number
  since: Time | null
}

/** Where an action goes, and for whom (`approval.as_before` of the package). */
export interface PlaceUse {
  /** Whose place it is: the name of the list, and the values that say for whom it is. Only a digest of it is kept. */
  belongs: readonly string[]
  /** Where it goes, such as the number of a bank account. Only a digest of it is kept. */
  place: readonly string[]
  /** It is known there when something arrived in this time. */
  withinMs: number
  /** A person is asked about the first one too. */
  asksFirst: boolean
}
/** What went to other places before, for the same one. */
export interface PlacesBefore {
  count: number
  since: Time
  last: Time
  /** The last one of them: its input says where it went. */
  lastAttempt: string
}

/** Somebody who gets what an action sends, counted with what went out to them before (`content.messagesToOne`, docs/agents/messages-to-one.md). Only digests: nobody is named. */
export interface MessageTo {
  /** What is written down: one digest for each spelling of the address, with the current key. */
  kept: readonly string[]
  /** What is looked for: those of the older keys too. */
  known: readonly string[]
  /** The run that began with what they have written. Its first answer to them is not counted. */
  answers: string | null
}
export interface MessagesUse {
  to: readonly MessageTo[]
  /** So many go out to one of them within the time. Null: this one goes out in any case, and is counted for the next. */
  most: number | null
  withinMs: number
}
/** What the one of them has got who has got the most: how many, and how many of them from which package. */
export interface MessagesSent {
  count: number
  from: Array<{ package: string; count: number }>
}

/** The time of an appointment, where there is only one of it (docs/agents/appointments.md). The calendar shows it only once it stands there, so the ledger holds it until then. */
export interface HourUse {
  /** In whose calendars. `name`: the same for everybody who writes there. Only a digest of it is kept. `isGuest`: this piece of work may invite them twice for the same time. */
  of: ReadonlyArray<{ name: string; isGuest: boolean }>
  dates: ReadonlyArray<{ from: Time; until: Time }>
  /** When it is until now, of one that is moved: what was done for exactly that time is this appointment itself. */
  before?: ReadonlyArray<{ from: Time; until: Time }>
  /** When the calendars were asked. What was done long before that, they have shown. */
  lookedAt: Date
  /** Attempts that whoever decides here has heard of. */
  known: readonly string[]
}
/** What another action takes of it in this moment. */
export interface HourTaken {
  attemptId: string
  /** `name` of the one of them in whose calendar that is. */
  name: string
  from: Time
  until: Time
}

export interface Claim {
  scope: RunScope
  requestKey: string
  actionId: string
  key: string[]
  input: JsonObject
  /** The system takes our key, so that sending twice does it once. */
  keyIsSent: boolean
  /** All of them have to leave room, or none is used. */
  limits: LimitUse[]
  /** What the package adds up. Whoever claims with the yes of a person leaves it out, because only what nobody has looked at is added up. */
  part?: PartUse
  /**
   * Money goes out with it. So nothing is claimed when the same action was done for a key that reads alike, as `RE 2027 0815` does beside `RE-2027-0815`.
   * `key`: what stands in the package, without what the gateway has added to do something once more. `agreed`: the attempt that a person has seen, and said yes all the same.
   */
  readsAlike?: { key: string[]; agreed: string | null }
  /** What the package wants to have as before. `isAgreed`: a person has said yes to this one, so it may go there, and after that the place is known. */
  place?: PlaceUse & { isAgreed?: boolean }
  /** To whom it goes, where a rule counts that over all agents. */
  messages?: MessagesUse
  /** The time that it takes in a calendar. */
  hours?: HourUse
  /**
   * What will stand there afterwards, so that a later one knows when it would change something back. `isSeen`: whoever claims has heard what the last one has left there.
   * `agreedAt`: a person has said yes to this one although two of ours set it in turns (`InTurns`).
   */
  leaves?: LeftUse & { isSeen?: boolean; agreedAt?: Date | null }
}

/** What was left before at a record is what this one would leave. Nobody has looked yet what stands there now. */
export interface SameLeft {
  attemptId: string
  runId: string
  /** When it was known that it stands there. */
  at: Date
  /** What took it back: a person, with the undo. */
  undoneBy: string | null
  /** A person has said that what stood there then is to stay. `now`: a digest of it. */
  kept: { at: Date; approvalId: string; now: string } | null
  /** Another one of ours has set something else there since. Null: nothing of ours has, so it was somebody in the system. */
  turns: InTurns | null
}

/** Two of ours that do not agree: one sets a field to this, the other one to something else, and the first one to this again. */
export interface InTurns {
  /** How often in `TURNS_MS` this stood there already, and the other one has set something else. */
  times: number
  /** Who has set the field, the newest first. `isSame`: to what this one would set it. `isAgreed`: after a person had said yes to it. */
  by: Array<{ runId: string; at: Date; isSame: boolean; isAgreed: boolean; by: OneOfOurs }>
  /** When a person has said that this one may set it, whatever the other one does. It holds for `AGREED_MS`. */
  agreedAt: Date | null
}
/** Who does something here: an agent of a workflow, or with `agent: null` a step of it. */
export interface OneOfOurs { package: string; workflow: string; agent: string | null; release: string }

/** Where an action leaves something, and what. */
export interface LeftUse {
  /** Whatever says which record it is. */
  record: readonly string[]
  /** The fields of it, and what stands in each then. Null: nobody can say, as with something that is on a list. */
  fields: ReadonlyArray<{ name: string; value: string | null }>
  /** What tells this from anything else that the same action could leave there. */
  value: readonly string[]
  agent: string | null
}

export type ClaimResult =
  /** The key is free, and every limit left room: go on with `send`. */
  | { kind: 'claimed'; attempt: Attempt }
  /** This key with this input was claimed before: `attempt` says how it stands. Do not send it. */
  | { kind: 'exists'; attempt: Attempt }
  /** This key was claimed with another input. */
  | { kind: 'key_reused'; attempt: Attempt }
  /** Nothing was claimed: `attempt` has another key, which a person reads as the same one. */
  | { kind: 'reads_alike'; attempt: Attempt }
  /** Nothing was claimed. `counter` names the first limit in the way, and `left` what it would still take. */
  | { kind: 'over_limit'; counter: string; left: Decimal }
  /** Nothing was claimed: together with what went out before it is too much without a yes of a person. */
  | { kind: 'adds_up'; before: PartsBefore }
  /** Nothing was claimed: it goes somewhere else than before, or it is the first one, and a person has to say yes. */
  | { kind: 'elsewhere'; found: { kind: 'another'; before: PlacesBefore } | { kind: 'first'; before: null } }
  /** Nothing was claimed: somebody who gets it has had as many messages as the rule lets go out. */
  | { kind: 'many_messages'; before: MessagesSent }
  /** Nothing was claimed: another action takes the same time in the same calendar in this moment. */
  | { kind: 'hour_taken'; before: HourTaken[] }
  /** Nothing was claimed: the last one has left the same there, and nobody has looked yet whether it still stands there. */
  | { kind: 'left_before'; before: SameLeft }
  /** Nothing was claimed: an amount is not one, or has another currency than its counter. */
  | { kind: 'refused'; code: 'bad_amount' | 'other_currency'; message: string }

/** What came out of an attempt. */
export type Settlement =
  | { state: 'done'; output: Json }
  | { state: 'failed'; problem: Problem }
  | { state: 'unknown'; problem: Problem }

/**
 * What was tried in the business systems, and what it took from the limits (GTW-3). It is written before the call leaves, so that a
 * restart never sends an action twice in silence, and never loses one.
 *
 * Every method rejects when the database does not answer: then the gateway does nothing. A change of an attempt and its event in the run
 * record are one transaction. `ledgerTests` of `../testing` holds a ledger to it.
 */
export interface Ledger {
  /**
   * Takes the key and reserves the amounts, both or neither, in one transaction.
   *
   * - Repeat: the same area, action, key and input give `exists` with the first attempt, whatever came out of it. A `failed` attempt frees
   *   its key: the next claim is a new attempt.
   * - Restart: a claim that was answered is there.
   * - Cancel: a canceled run keeps what it claimed. The gateway settles it.
   */
  claim(claim: Claim): Promise<ClaimResult>

  /**
   * Writes down that the call leaves now. Call it right before, never after.
   *
   * - Repeat: allowed only when `keyIsSent` was true: `sent` counts up. Otherwise it rejects with `LedgerRefused`, because the call may be
   *   on its way already.
   * - Restart: an attempt that is `sent` is not sent again by itself: look at the system, or say `unknown`.
   * - Cancel: does not concern it.
   */
  send(areaId: string, attemptId: string): Promise<Attempt>

  /**
   * Says what came out. `done` confirms the reserved amounts, `failed` releases them, and `unknown` keeps them reserved. `by` is needed to
   * end an attempt that is `unknown`: who says so, and what they saw and where.
   *
   * - Repeat: the same end again changes nothing and gives the attempt. Another end than the first rejects with `LedgerRefused`: when a
   *   late answer contradicts it, the caller has to say so loudly.
   * - Restart: an end that was answered is there.
   * - Cancel: does not concern it. An action that left is always settled.
   */
  settle(areaId: string, attemptId: string, settlement: Settlement, by?: { actor: Actor; saw: string }): Promise<Attempt>

  /**
   * One attempt, or null.
   *
   * - Repeat: only reads.
   * - Restart: the same answer.
   * - Cancel: does not concern it.
   */
  get(areaId: string, attemptId: string): Promise<Attempt | null>

  /**
   * The attempts that are not over: `claimed`, `sent` and `unknown`, the oldest first. The gateway asks for them after a restart.
   *
   * - Repeat: only reads.
   * - Restart: the same answer.
   * - Cancel: does not concern it.
   */
  open(areaId: string): Promise<Attempt[]>
}

/**
 * Nobody can look now what became of an attempt, because something has to be repaired first. That proves nothing and is no answer: the attempt stays as
 * it is, and whoever asked for it asks again later.
 */
export class CannotLookYet extends Error {
  override readonly name: string = 'CannotLookYet'
}

/** A step of an attempt that the ledger does not allow. */
export class LedgerRefused extends Error {
  override readonly name = 'LedgerRefused'
  constructor(
    readonly attemptId: string,
    readonly from: AttemptState | null,
    readonly to: AttemptState,
    reason: string,
  ) {
    super(`Attempt ${JSON.stringify(attemptId)} cannot go from ${from ?? 'nothing'} to ${to}: ${reason}`)
  }
}
