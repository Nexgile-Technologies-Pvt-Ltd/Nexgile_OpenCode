/**
 * What the people part of the Runtime works with: a request that waits for a person (an approval or a question), and what the person says.
 *
 * Amounts and numbers are decimal text, never a JavaScript number. Times are `Date` inside, ISO text in what is stored and sent.
 */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

/** Whom the package names: a role in the area, or one person. */
export type Who = `role:${string}` | `person:${string}`

export interface Money {
  value: string
  currency: string
}

/** Everything that an approval is bound to. With one other value it does not fit any more. */
export interface ApprovalSubject {
  actionId: string
  input: Json
  releaseDigest: string
  caseId: string | null
  amount: Money | null
  /** Digest of the data that the decision used, or null when the action used none. */
  seen: string | null
}

export type SubjectPart = 'action' | 'input' | 'release' | 'case' | 'amount' | 'seen'

/** One line of what the person sees below the sentence. */
export interface Fact {
  label: string
  value: Json
  /** Where it comes from, for example `ledgerly: invoice 4711`. */
  source: string | null
  /** When it was read there, ISO time. */
  at: string | null
  /** Text of somebody outside, such as a customer's message: the page marks it. */
  outside: boolean
  /** Set when the value is kept back from the person, with the reason that the page shows in its place. */
  hidden?: string
}

/** What the person sees when they decide. It is kept word for word with the decision. */
export interface Shown {
  sentence: string
  effect: 'reversible' | 'compensated' | 'final'
  facts: ReadonlyArray<Fact>
}

/** Why somebody may not approve this request. */
export type NotBecause = 'started' | 'acted_for' | 'changed'

export interface NotBy {
  person: string
  because: NotBecause
}

export interface ApprovalRequest {
  /** The same after a restart: run, step and number of the call. */
  requestKey: string
  runId: string
  stepId: string
  agentId: string | null
  subject: ApprovalSubject
  by: Who
  standIn: Who | null
  people: 1 | 2
  deadlineMs: number
  asked: { rule: string; words: string }
  shown: Shown
  notBy: ReadonlyArray<NotBy>
  /** Set when the package allows a person to approve what they started, with the reason it gives. */
  ownAllowed: { reason: string } | null
}

/**
 * - `waiting`: open, somebody can decide.
 * - `yes`: every needed person said yes, and the action has not used it yet.
 * - `used`: the action used it. It is never used again.
 * - `no`: somebody said no.
 * - `ended`: nobody answered until the last end.
 * - `withdrawn`: the run is over, or the request changed.
 */
export type ApprovalState = 'waiting' | 'yes' | 'used' | 'no' | 'ended' | 'withdrawn'

export type FormField =
  | (FieldBase & { kind: 'choice'; options: ReadonlyArray<{ value: string; label: string }> })
  | (FieldBase & { kind: 'number'; min?: string; max?: string })
  | (FieldBase & { kind: 'date'; min?: string; max?: string })
  | (FieldBase & { kind: 'text'; maxLength?: number })
  | (FieldBase & { kind: 'file'; maxBytes?: number; types?: ReadonlyArray<string> })

interface FieldBase {
  id: string
  label: string
  help?: string
  required: boolean
}

/** A file in an answer: the text of the answer names it, the bytes are in the object store under the digest. */
export interface AnswerFile {
  file: string
  name: string
  type: string
  bytes: number
}

export type AnswerValue = string | AnswerFile | null
/** The checked answer, one value for each field of the form: the output of the step. */
export type Answer = { [field: string]: AnswerValue }
