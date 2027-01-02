/** What the ledger knows beyond the contract (`../contracts/ledger.ts`): when to look, what was seen, what does not fit. */
import type { Attempt, DoneThere, Json, JsonObject, KeptOtherwise } from '../contracts/index.ts'
import type { AreaTx, SettledBy } from '../store/index.ts'

/** A field that stands there otherwise than it was sent, with what stands there now: null when nothing does, or when nobody may see it. */
export interface FieldKept extends KeptOtherwise {
  now: string | null
}
/** What a look has found beside that it happened (docs/agents/kept-otherwise.md). Also when the check of the action cannot see it because of that. */
export interface KeptThere {
  package: string
  /** The connection of the area that was asked. */
  connection: string
  fields: readonly FieldKept[]
  /** Texts that stand there whole although the system has cut shorter ones before. */
  whole: ReadonlyArray<{ field: string; letters: number }>
}

/** What somebody saw of the business system. `otherwise`: what stands there otherwise than it was sent. */
export type Evidence =
  /** `times` above 1: the system did it more than once. `notes`: what the reader has to know about the output (`ActionResult`). `things`: what it has worked on there. */
  | { saw: 'happened'; output: Json; times?: number; notes?: string[]; things?: readonly DoneThere[]; otherwise?: KeptThere }
  /** The answer to a call, also one that came late: the system says that it did it, and a look has to show it. */
  | { saw: 'said_done'; output: Json; notes?: string[]; things?: readonly DoneThere[] }
  /**
   * `details`: what the caller wants to know about it later. It is kept with the attempt. `ofAttempt`: it holds for every call of the attempt, also when a look has found this answer.
   * `notArrived`: this call never came to the system, so it says nothing about the one before it, and the next one may arrive. `goesOn`: nothing is on its way, and the same call goes on
   * where the last one ended.
   */
  | { saw: 'not_happened'; code: string; message: string; details?: Json; ofAttempt?: true; notArrived?: true; goesOn?: true; otherwise?: KeptThere }
  /** `forGood`: no later look will show more, so nobody waits for one. `clearInMs`: so long after this, the same call can say it, and before that nobody asks. `mayBeAPart`: what stands there can be a part of it, so no other look is taken for a proof. */
  | { saw: 'unclear'; code: string; message: string; forGood?: true; clearInMs?: number; mayBeAPart?: true }
  /** An agent of another platform has taken the work, and is done later. `waitsFor`: the turn of its task. At `until`, nobody waits any longer. */
  | { saw: 'at_work'; waitsFor: string; until: Date }

/** Where the evidence comes from: the answer to the call itself, or a look at the system with the action's `check`. */
export type EvidenceFrom = 'answer' | 'check'

export type ContradictionKind =
  /** It counted as failed, and it happened. */
  | 'happened_after_all'
  /** A person said that it happened, and the system shows that it did not. */
  | 'did_not_happen'
  | 'more_than_once'
  /** It was done, and about money, a day or a number something else stands there than what was sent. */
  | 'kept_otherwise'

/** A loud entry for the operator. It never changes the state of an attempt. */
export type Contradiction = {
  kind: ContradictionKind
  at: string
  from: EvidenceFrom
  times: number
  /** For a person: why it is one. What was seen is in the run record. */
  message: string
}

/** A person who says how an unknown attempt ended. */
export interface PersonsAnswer {
  person: string
  saw: 'happened' | 'not_happened'
  /** Where the person looked, for example "list of refunds in Ledgerly". */
  where: string
  /** What the person saw there. */
  words: string
}

/** A person looked, and could not tell. */
export type CouldNotTell = Omit<PersonsAnswer, 'saw'>

export interface ClaimOptions {
  /** The attempt that this one takes back. When another one does so already, it `exists`, whatever its key is. */
  undoes?: string
  /** The attempt of the same piece of work that this one takes back when a step or an agent of the run does so itself. It is only written down: what may happen does not depend on it. */
  makesUpFor?: string
  /**
   * What is kept in place of the input and the key fields, for example with signs in place of hidden values. Whether two inputs
   * or two keys are the same is decided by the true ones, of which only digests are kept.
   */
  shown?: { input: JsonObject; key: string[] }
  /** For whoever goes on with the attempt after a restart. */
  note?: JsonObject
  /** What else is written down when it is claimed, and only then: in the same transaction. */
  also?: (tx: AreaTx, attemptId: string) => Promise<void>
}

export interface LedgerAttempt extends Attempt {
  input: JsonObject
  /** What the reader has to know about `output`. */
  notes: string[]
  /** What stands there otherwise than it was sent. */
  otherwise: FieldKept[]
  keyIsSent: boolean
  /** What the business system gets as the key. The same for every call with this key. */
  sentKey: string
  sentAt: Date | null
  /** Until then the caller may still get its answer. */
  answerBy: Date | null
  /** How long late answers may take after that. */
  lateMs: number
  /** The last look while it was `sent`. */
  lookedAt: Date | null
  /** When the sweep looks at it by itself, or null. */
  lookAt: Date | null
  /** The system said that it did it, and no look has shown it yet, or none did at all. */
  isAnswered: boolean
  /** The attempt that this one takes back, or null. */
  undoes: string | null
  /** What the caller wrote beside the claim (`ClaimOptions`). */
  note: JsonObject
  endedBy: SettledBy | null
  contradiction: Contradiction | null
  /** Who took note of the loud entry. */
  notedBy: string | null
  /** The turn of the task of another agent for which it waits, or null. Until it goes on, nobody sends or looks. */
  waitsFor: string | null
}

export type EvidenceResult =
  /** The attempt has this result now. */
  | { kind: 'settled'; attempt: LedgerAttempt }
  /** Nothing changed: it had this result already, or what was seen proves nothing yet. */
  | { kind: 'same'; attempt: LedgerAttempt }
  /** It has another result already. The state stays, and the operator gets a loud entry. */
  | { kind: 'contradiction'; attempt: LedgerAttempt }
