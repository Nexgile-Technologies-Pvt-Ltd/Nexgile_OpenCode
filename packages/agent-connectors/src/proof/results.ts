/** What a check of a connection says about each action and start of a system, and in which words (RDY-3, docs/agents/check-a-connection.md). */
import type { Apart } from './shape.ts'

export const STATES = ['works', 'refused', 'differs', 'not_tried'] as const
/** `refused`: the system or the settings say no, and that is right. `differs`: the system does something else than its made-up copy. */
export type CheckState = (typeof STATES)[number]

/** Why something was refused, or not tried. */
export const WHYS = {
  // refused, and right so
  right_missing: 'the account may not',
  settings: 'the settings of the connection do not allow it',
  person_needed: 'only a person can do it, and this connection signs in as a program',
  other_sign_in: 'it needs another way to sign in',
  plan: 'the plan of the account does not have it',
  // not tried
  not_allowed: 'you did not allow it',
  before: 'something before it did not work',
  lasts: 'nobody could take it away again',
  thing_missing: 'the account has nothing to try it with',
  odd: 'an answer was so odd that the check could not go on',
  not_reached: 'the check does not come to it',
  not_told: 'you did not say with what',
  not_done: 'nobody has done over there what the check asked for',
  busy: 'the system took no more calls',
  away: 'the system did not answer',
  sign_in: 'the sign-in ended',
  stopped: 'the check was stopped before',
} as const
export type Why = keyof typeof WHYS

export const DIFFERENCES = ['missing', 'kind', 'empty', 'status', 'refusal', 'taken', 'result', 'late', 'slow', 'unreadable', 'not_found_again', 'not_told'] as const satisfies ReadonlyArray<Apart['what'] | string>

/** One thing in which the real system is not as the copy. It holds no value, no address and no words of the system. */
export interface Difference {
  /**
   * An `Apart`, or `status`: another number. `refusal`: it says no to what the copy takes, or no in another way. `taken`: it takes what the copy refuses.
   * `result`: it says yes, and afterwards it is not as it should be. `late`: it needs longer until it shows what was done. `slow`: its answer took longer.
   * `unreadable`: we cannot read its answer. `not_found_again`: our own mark does not lead back to what was done. `not_told`: a start is silent about it.
   */
  what: (typeof DIFFERENCES)[number]
  /** The request, as the description writes it: `GET /tasks/{task}`. Null: it is about the whole action. */
  line: string | null
  /** The place in the answer, or the field of the output. */
  at: string | null
  ours: string
  theirs: string
}

export interface Checked {
  kind: 'account' | 'action' | 'start' | 'choice' | 'fields' | 'channel'
  name: string
  state: CheckState
  why: Why | null
  /** Beside `why`: the action that did not work before, or the words that a round has for it. */
  about: string | null
  differences: Difference[]
  /** Of its slowest call. Null: nothing was asked. */
  ms: number | null
  /** How often it was tried. */
  times: number
  /** It was asked, and nothing came that it could have told. */
  isOnlyAsked?: true
}

/** Something that the check has made and could not take away. */
export interface LeftBehind {
  /** The action that made it. */
  action: string
  /** Its name over there, which begins with "Nexgile check". */
  name: string
  /** What the system calls it: its number or its address. */
  at: string | null
  /** Nothing takes such a thing away. Else it was tried, and did not work. */
  isForGood: boolean
}

export interface CheckReport {
  system: string
  /** The version of the interface that the description asks for, such as `v1.0`. */
  version: string | null
  /** The day on which it was read, or tried, as `2027-01-04`. */
  day: string
  ms: number
  /** Whether what changes something was allowed. */
  isWhole: boolean
  isStopped: boolean
  results: Checked[]
  made: number
  takenAway: number
  left: LeftBehind[]
}

const RANK: readonly CheckState[] = ['not_tried', 'works', 'refused', 'differs']
/** Each difference once: a list that came in two pages has the same one in both. */
export const onceEach = (differences: readonly Difference[]): Difference[] => [...new Map(differences.map((each) => [JSON.stringify([each.what, each.line, each.at]), each])).values()]
/** What several tries of the same say together: a difference counts more than a no, and that more than a yes. */
export function together(one: Checked, other: Checked): Checked {
  const [more, less] = RANK.indexOf(other.state) > RANK.indexOf(one.state) ? [other, one] : [one, other]
  const { isOnlyAsked: _, ...said1 } = more
  return { ...said1, ...(one.isOnlyAsked && other.isOnlyAsked && { isOnlyAsked: true as const }), differences: onceEach([...one.differences, ...other.differences]), ms: one.ms === null && other.ms === null ? null : Math.max(one.ms ?? 0, other.ms ?? 0), times: more.times + less.times }
}

export const countsOf = (results: readonly Checked[]): Record<CheckState, number> => Object.fromEntries(STATES.map((state) => [state, results.filter((one) => one.state === state).length])) as Record<CheckState, number>

/** One sentence for a person. The Console has the same ones in its own languages (`connections.check.difference.*`). */
export function sayDifference({ what, at, ours, theirs }: Difference): string {
  const place = at === null || at === '' ? 'the answer' : `"${at}"`
  switch (what) {
    case 'missing': return `${place} is not in the answer${theirs === '' ? '' : `. It could be called ${theirs.split(', ').map((one) => `"${one}"`).join(' or ')}`}`
    case 'kind': return `${place} is ${sayKinds(theirs)}, and in our copy ${sayKinds(ours)}`
    case 'empty': return `${place} can be empty, and in our copy it never is`
    case 'status': return `the status is ${theirs}, and in our copy ${ours}`
    case 'refusal': return ours === '' ? `it says no (${theirs}), and our copy takes it` : `it says no with ${theirs}, and our copy with ${ours}`
    case 'taken': return `it takes what our copy refuses (${ours})`
    case 'result': return `it says yes, and ${place} is not as it was sent`
    case 'late': return `it shows only after ${theirs} what was done, and the description says ${ours}`
    case 'slow': return `an answer took ${theirs}, and we expect it within ${ours}`
    case 'unreadable': return `we cannot read its answer${at === null ? '' : ` at ${place}`}`
    case 'not_told': return 'it does not tell what the check has done'
    case 'not_found_again': return 'what was done is not found again by our own mark, so after a lost answer nobody can tell whether it was done'
  }
}
const KIND_WORDS: Readonly<Record<string, string>> = { empty: 'empty', yes_no: 'yes or no', number: 'a number', text: 'a text', list: 'a list', object: 'an object with fields' }
const sayKinds = (kinds: string): string => kinds.split('|').map((one) => KIND_WORDS[one] ?? one).join(' or ')
