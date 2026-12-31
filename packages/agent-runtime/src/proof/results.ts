/**
 * What a check of a database, an index, a model or a check of texts says about each of its steps, and in which words (RDY-4,
 * docs/agents/check-a-connection.md). No value that stood in a row, no text and no name of the company is in it: only which kind a value has and how
 * long it is.
 */
import type { CheckState, Why } from '@nexgile/agent-connectors/proof'

export const PROOF_KINDS = ['database', 'index', 'model', 'cloud-check'] as const
export type ProofKind = (typeof PROOF_KINDS)[number]

/** The number out of what a system says about itself, which can also name the machine it runs on. Null: it says none. */
export const versionIn = (said: unknown): string | null => (typeof said === 'string' ? (/\d+(?:\.\d+)+/.exec(said) ?? /\d+/.exec(said))?.[0] ?? null : null)

/** The steps, by the kind that has them, in the order in which they come. `about` says which one of several it is: a type, a rule, a language. */
export const STEPS = {
  database: ['sign_in', 'rights', 'schema', 'type', 'zone', 'clock', 'rows', 'count', 'find', 'more', 'too_large', 'too_slow', 'stop', 'person', 'row_rights', 'question'],
  index: ['sign_in', 'rights', 'fields', 'read', 'words', 'meaning', 'one', 'make', 'write', 'near', 'readers', 'change', 'delete', 'many', 'slow', 'other_size', 'drop'],
  model: ['answer', 'tool', 'shape', 'stream', 'picture', 'longest', 'too_long', 'busy', 'tokens', 'no_key', 'ends'],
  'cloud-check': ['sign_in', 'finds', 'lets_through', 'together', 'long_text', 'own'],
} as const satisfies Record<ProofKind, readonly string[]>
export type StepName<Kind extends ProofKind = ProofKind> = (typeof STEPS)[Kind][number]

/** Why something was refused or not tried. Those of a ready connection hold here too. */
export const MORE_WHYS = {
  // refused, and right so
  not_there: 'the system does not have it',
  // not tried
  no_place: 'the check has no tables of its own there: nobody gave it a schema',
  only_reads: 'the check may only read here',
  has_key: 'this connection signs in with a stored key',
  costs: 'you did not allow what costs more',
  not_busy: 'it took all calls of the check',
  not_said: 'the system does not say it',
  takes_long: 'what is written there is found only after hours, and the maker says so',
  own_index: 'the connection is for an index of its own, and names none of the company',
  not_set: 'it finds nothing of this kind in any language, so it is not turned on there',
  keeps_files: 'the store keeps whole files and cuts them itself',
} as const
export type ProofWhy = Why | keyof typeof MORE_WHYS

/**
 * One thing in which it is not as it should be.
 *
 * `kind`: another sort of value. `value`: another value of the same sort. `missing`: nothing came. `added`: something came that must not. `right`: the
 * account may do what it must not. `count`: another number of rows, parts or tokens. `slow`: it took longer. `refusal`: it says no. `taken`: it did not
 * say no. `not_found`: what has to be found is not. `not_ended`: it went on after it was stopped. `ends`: its maker
 * takes it away soon.
 */
export const APARTS = ['kind', 'value', 'missing', 'added', 'right', 'count', 'slow', 'refusal', 'taken', 'not_found', 'not_ended', 'ends'] as const
export interface Apart {
  what: (typeof APARTS)[number]
  /** Which of several values: `smallest`, `largest`, `empty`. Null: the step has only one. */
  at: string | null
  /** A kind and a length, a number or a code. Never a value of the company. */
  ours: string
  theirs: string
}

/** What a step has measured: `ours` and `theirs` for tokens, `calls`, `waited` in milliseconds, `rows`, `parts`. */
export type Facts = Readonly<Record<string, number>>

export interface StepResult {
  step: StepName
  /** Such as `numeric(38,10)` or `hate`. Null: there is only one of this step. */
  about: string | null
  state: CheckState
  why: ProofWhy | null
  /** Beside `why: before`: the step that did not work. Else a day or a code that belongs to the reason. */
  because: string | null
  differs: Apart[]
  facts: Facts
  /** Of its slowest answer. Null: nothing was asked. */
  ms: number | null
}

export interface ProofReport {
  kind: ProofKind
  /** Such as `postgresql` or `qdrant`. */
  system: string
  /** Such as `PostgreSQL`. */
  title: string
  /** What it says about its version. Null: it does not. */
  version: string | null
  /** The day on which it began, as `2027-01-04`. */
  day: string
  ms: number
  /** Whether it might make something of its own. */
  isWhole: boolean
  isStopped: boolean
  results: StepResult[]
  made: number
  takenAway: number
  /** What could not be taken away. Its names are made by the check. */
  left: string[]
}
