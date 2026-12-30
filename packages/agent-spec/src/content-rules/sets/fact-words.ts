/** Which text of Studio says how a number of an area stands, and what a rule wants it to be (GRD-1). The page and the reports use the same ones. */
import { type AreaFactId, type Bound, isLeast, numberOf } from './facts.ts'

/** 1 says yes, and 0 says no. */
const YES_OR_NO: ReadonlySet<AreaFactId> = new Set<AreaFactId>(['record_copies', 'record_stream', 'files_unscanned', 'network_limited'])
/** These have no words for 0, because none of them can be 0, and words for "without end", because the others always have a number. */
const TIMES: ReadonlySet<AreaFactId> = new Set<AreaFactId>(['record_days', 'session_hours', 'idle_minutes'])

export interface FactWords {
  /** The key of the text. With a `count` there is one text for one and one for more. */
  key: string
  count?: number
}
const wordsOf = (fact: AreaFactId, what: string, count?: number): FactWords => ({ key: `studio.contentRules.sets.facts.${fact}.${what}`, ...(count !== undefined && { count }) })

export function wordsOfValue(fact: AreaFactId, value: number | null): FactWords {
  if (value === null) return TIMES.has(fact) ? wordsOf(fact, 'endless') : { key: 'studio.contentRules.sets.facts.noNumber' }
  if (value === 0 && !TIMES.has(fact)) return wordsOf(fact, 'none')
  return YES_OR_NO.has(fact) ? wordsOf(fact, 'on') : wordsOf(fact, 'now', value)
}
export function wordsOfBound(fact: AreaFactId, bound: Bound): FactWords {
  if (YES_OR_NO.has(fact) || (!isLeast(bound) && bound.most === 0)) return wordsOf(fact, 'wanted')
  return wordsOf(fact, isLeast(bound) ? 'least' : 'most', numberOf(bound))
}
/** What somebody does to make it right. The sentence can name the number. */
export const wordsOfRepair = (fact: AreaFactId, bound: Bound): Required<FactWords> => ({ ...wordsOf(fact, 'repair'), count: numberOf(bound) })
export const wordsOfFact = (fact: AreaFactId): FactWords => wordsOf(fact, 'about')
