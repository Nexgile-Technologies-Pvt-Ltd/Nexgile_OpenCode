/** A no of the gateway. The checks throw it, and `act` makes a result of it: nobody outside of this folder sees an exception. */
import { CannotLookYet, type JsonObject, NotNow, type OthersWords, type PauseWithEnd, type Problem, REFUSALS, type Refusal } from '../contracts/index.ts'
import type { HeldForMorning } from '../night-rest/index.ts'

export class Refused extends Error {
  override readonly name = 'Refused'
  /**
   * `message` is what an agent reads: a short sentence that helps it to go on, without the text of a policy. `details` is the full
   * reason, for the record alone.
   */
  constructor(
    readonly code: Refusal,
    message: string = `${REFUSALS[code]}.`,
    readonly details?: JsonObject,
    /** The observations that do not hold any more. */
    readonly changed?: string[],
    /** What whoever has said yes reads in place of `message`, when that names something that they may not see. */
    readonly toApprovers?: string,
    /** `message` begins with words of somebody else: of the person who has said no, or of what stands in the system. */
    readonly quotes: OthersWords | null = null,
  ) {
    super(message)
  }

  /** For the record. */
  get problem(): Problem {
    return { code: this.code, message: this.message, ...(this.details ? { details: this.details } : {}) }
  }
}

/** The person behind a request has to connect their account of this system first. That is no refusal: they are asked, and the run waits. */
export class AccessMissing extends Error {
  override readonly name = 'AccessMissing'
  constructor(
    readonly connection: string,
    readonly personId: string,
  ) {
    super(`The person has not connected their account of "${connection}"`)
  }
}

/** The system asks something back before it does the work, and a person was asked. That is no refusal: the run waits for the answer. */
export class SystemAsks extends Error {
  override readonly name = 'SystemAsks'
  constructor(readonly questionId: string) {
    super('The system asks something back')
  }
}

/**
 * No action worker is there, or free, that can do it. That is no refusal: the run waits for one. `isAtWork`: an agent of another platform is at work, and
 * the run waits for its end. `broken`: the connection that somebody has to repair first, as the package calls it.
 * `attemptId`: the call that has left already, when nobody can look what became of it.
 */
export class WorkerMissing extends CannotLookYet {
  override readonly name = 'WorkerMissing'
  constructor(
    readonly waitId: string,
    readonly isAtWork = false,
    readonly broken?: string,
    readonly attemptId?: string,
  ) {
    super(broken !== undefined ? `The connection "${broken}" has to be repaired first` : isAtWork ? 'The other agent is not done yet' : 'No action worker is there that can do it')
  }
}

/** A check asked the business system, and nobody answered there. That can pass, and nobody knows when. */
export class SystemSilent extends Refused {
  constructor(message: string, details?: JsonObject) {
    super('unavailable', message, details)
  }
}

/** The system takes no more calls for now, so nobody can see what became of one that has left. The run waits and asks again: this proves nothing. */
export class SystemBusy extends NotNow {}

/** It would make a telephone ring at night, and may go out at `held.until`. */
export class NotAtThisHour extends Refused {
  constructor(
    message: string,
    readonly held: HeldForMorning,
  ) {
    super('not_at_this_hour', message, { until: held.until.toISOString(), because: held.because, clock: held.zone })
  }
}

/** Whoever said yes has taken it back before the call left. That is no refusal: people are asked anew. */
export class AskedAnew extends Refused {}

/** Something that a check needs is away: that passes, and the same request can have an answer then. */
/** Somebody has paused it, and said until when. */
export class Paused extends Refused {
  constructor(
    message: string,
    details: JsonObject,
    readonly pause: PauseWithEnd,
  ) {
    super('stopped', message, details)
  }
}

export class RefusedForNow extends Refused {
  constructor(message: string, details?: JsonObject) {
    super('unavailable', message, details)
  }
}
