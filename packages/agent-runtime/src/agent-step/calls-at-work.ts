/**
 * What is kept of a call of a model while it is on its way (SEE-7, #2217). A run that is canceled in the middle of a call begins no step any more, so the
 * step that writes the call into the record never comes. The end of the run writes it then, from what is kept here, together with its cost.
 */
import type { Actor, RunEvent, RunScope } from '../contracts/index.ts'

/** An event with its name in the record. */
export interface NamedEvent {
  key: string
  event: RunEvent
}

export interface CallAtWork {
  /** The durable step in which the model is asked. The same call after a stop of the program has the same. */
  key: string
  /** The name of the event that tells the call: when it stands in the record, nothing is kept here any more. */
  eventKey: string
  actor: Actor
  /** That event as it is when nobody can say what the call has used: with the most. */
  most: RunEvent
}

export interface CallsAtWork {
  /** Just before the model is asked. False: the run is over, and the call may not go out. */
  begins(scope: RunScope, call: CallAtWork): Promise<boolean>
  /** The call was broken off with its run, or came to its end too late for the step that tells it. None: nothing was sent. True: the end of the run writes them down. */
  tells(scope: RunScope, key: string, said: readonly NamedEvent[]): Promise<boolean>
}
