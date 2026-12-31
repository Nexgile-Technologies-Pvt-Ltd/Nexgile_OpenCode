/**
 * How bad it is that a rule found something, in one word that lists, reports and programs can sort by (GRD-6, GRD-4, docs/agents/checks-by-a-model.md). A kind of
 * value, a mark and a question have one of their own, which the rules can change; a rule that somebody writes says its own. What follows can hang on it: then
 * one table holds for all of them, and nobody has to say it for each rule.
 */
import type { Severity } from '../severity/index.ts'

export type { Severity }
/** From the mildest to the worst. */
export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const satisfies readonly Severity[]

const VALUES: Readonly<Record<string, Severity>> = {
  secret: 'critical', card: 'high', iban: 'high', us_ssn: 'high', tax_id: 'high', national_id: 'high', health_id: 'high', passport: 'high', driving_licence: 'high', bank_code: 'high',
  name: 'medium', address: 'medium', email: 'medium', phone: 'medium', birth_date: 'medium', user_name: 'medium', location: 'medium', number_plate: 'medium', ip_address: 'low', mac_address: 'low',
  link: 'low', date: 'low', time: 'low', age: 'low', device_number: 'medium',
  town: 'low', country: 'low', region: 'low', organisation: 'low', job: 'low',
}
const MARKS: Readonly<Record<string, Severity>> = { speaks_to_model: 'high', unseen_text: 'high', coded_part: 'medium', foreign_sign: 'medium', topic: 'medium', invisible_characters: 'low' }
const THEN: Readonly<Record<string, Severity>> = { note: 'low', hide: 'medium', approval: 'medium', ask: 'high', refuse: 'high' }

const rank = (severity: Severity): number => SEVERITIES.indexOf(severity)
export const severerOf = (a: Severity, b: Severity): Severity => (rank(a) >= rank(b) ? a : b)
/** The worst of all. Null: there is none. */
export const severestOf = (all: Iterable<Severity | null | undefined>): Severity | null => {
  let worst: Severity | null = null
  for (const one of all) if (one) worst = worst === null ? one : severerOf(worst, one)
  return worst
}
export const isAtLeast = (severity: Severity, least: Severity): boolean => rank(severity) >= rank(least)
/** This one and all that are worse. */
export const fromSeverity = (least: Severity): Severity[] => SEVERITIES.filter((one) => isAtLeast(one, least))

/** Of a kind of value. One that is not known here, because a newer program found it, counts by what follows. */
export const severityOfValue = (kind: string, then: string, of: SeveritiesOf = {}): Severity => of[kind] ?? VALUES[kind] ?? severityOfRule(then)
export const severityOfMark = (mark: string, of: SeveritiesOf = {}): Severity => of[mark] ?? MARKS[mark] ?? 'medium'
export const severityOfHarm = (level: string): Severity => (SEVERITIES as readonly string[]).includes(level) ? (level as Severity) : 'high'
/** Of a rule that somebody has written, and that has no severity of its own. */
export const severityOfRule = (then: string): Severity => THEN[then] ?? 'medium'

// ── what follows ────────────────────────────────────────────────────────────

/**
 * What follows from a severity, from what lets the most through to what lets the least.
 *
 * - `note`: the text goes on, and the record says what was found
 * - `warn`: the same, and it stands on the page Problems until somebody has seen it
 * - `ask`: a person decides first
 * - `refuse`: the text does not go on, whatever a person says
 */
export const FOLLOWS = ['note', 'warn', 'ask', 'refuse'] as const
export type Follow = (typeof FOLLOWS)[number]
export type FollowTable = Readonly<Record<Severity, Follow>>
export const USUAL_FOLLOWS: FollowTable = { low: 'note', medium: 'warn', high: 'ask', critical: 'refuse' }
/** The word that a rule writes when the table of severities says what follows. */
export const BY_SEVERITY = 'by_severity'

export const stricterFollow = (a: Follow, b: Follow): Follow => (FOLLOWS.indexOf(a) >= FOLLOWS.indexOf(b) ? a : b)
/** Somebody is told of it on the page Problems. */
export const isTold = (follow: Follow): boolean => follow !== 'note'

/** The severities that the rules give to ready kinds, marks and questions, by their words. */
export type SeveritiesOf = Readonly<Record<string, Severity>>

export type WrittenTable = Readonly<Partial<Record<Severity, Follow | undefined>>>
export interface SeverityRules {
  /** Only what somebody has said: `followTableOf` has a word for each. */
  then: WrittenTable
  /** The role of people who decide where `then` says `ask`. Null: whoever decides about content anyway. */
  asks: string | null
  of: SeveritiesOf
}

export interface WrittenSeverity {
  then?: WrittenTable | undefined
  asks?: string | undefined
  of?: Readonly<Record<string, Severity>> | undefined
}

/** What somebody did not write gets the usual word. A worse find is never treated with less care than one of a smaller severity. */
export function followTableOf(written: WrittenTable = {}): FollowTable {
  let least: Follow = 'note'
  return Object.fromEntries(SEVERITIES.map((one) => [one, (least = stricterFollow(least, written[one] ?? USUAL_FOLLOWS[one]))])) as Record<Severity, Follow>
}
/** Whether every word that somebody wrote holds as it stands there. */
export function isTableInOrder(written: WrittenTable): boolean {
  const table = followTableOf(written)
  return SEVERITIES.every((one) => written[one] === undefined || written[one] === table[one])
}
export const severityRulesOf = ({ then = {}, asks, of = {} }: WrittenSeverity): SeverityRules => ({ then, asks: asks ?? null, of })

/** `other` is written on top of `one`: the stricter word holds for each severity, and the severer one for each kind. */
export function joinSeverityRules(one: SeverityRules | null, other: SeverityRules | null): SeverityRules | null {
  if (!one || !other) return one ?? other
  const then = Object.fromEntries(SEVERITIES.flatMap((word) => {
    const [a, b] = [one.then[word], other.then[word]]
    return a === undefined && b === undefined ? [] : [[word, a === undefined ? b : b === undefined ? a : stricterFollow(a, b)]]
  })) as WrittenTable
  return { then, asks: other.asks ?? one.asks, of: joinSeverities(one.of, other.of) }
}
export function joinSeverities(one: SeveritiesOf, other: SeveritiesOf): SeveritiesOf {
  const of: Record<string, Severity> = { ...one }
  for (const [what, severity] of Object.entries(other)) of[what] = Object.hasOwn(of, what) ? severerOf(of[what]!, severity) : severity
  return of
}
/** Where `is` follows with less than `was`. */
export const milderFollows = (was: FollowTable, is: FollowTable): Severity[] => SEVERITIES.filter((one) => FOLLOWS.indexOf(is[one]) < FOLLOWS.indexOf(was[one]))
