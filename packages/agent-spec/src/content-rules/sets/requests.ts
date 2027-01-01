/**
 * What a person can ask of a company about their own data, which laws among the ready sets give them that right, and what came of it (GRD-2,
 * docs/agents/requests-of-people.md). A Runtime keeps the requests and counts their days. Studio gets their numbers and days, and never who asked.
 */
import type { LawSetId } from './law-set.ts'

/** `limit`: use it only for what is needed. `no_automation`: let no program decide about them alone. `explain`: how a program came to its decision. */
export const REQUEST_KINDS = ['know', 'copy', 'correct', 'delete', 'limit', 'no_sale', 'no_automation', 'explain'] as const
export type RequestKind = (typeof REQUEST_KINDS)[number]
export const isRequestKind = (word: string): word is RequestKind => REQUEST_KINDS.some((kind) => kind === word)

export const REQUEST_LAWS = ['gdpr', 'ccpa', 'pdpa-sg', 'privacy-au', 'hipaa'] as const satisfies readonly LawSetId[]
export type RequestLaw = (typeof REQUEST_LAWS)[number]

export const REQUEST_ANSWERS = ['done', 'partly', 'refused'] as const
export type RequestAnswer = (typeof REQUEST_ANSWERS)[number]

/** Why not all of it was done. Each of these laws wants the reason to be written down. */
export const REQUEST_WHYS = ['law_keeps', 'legal_case', 'not_proven', 'nothing_here', 'others_rights', 'too_much', 'other'] as const
export type RequestWhy = (typeof REQUEST_WHYS)[number]

/** So many requests of one day are told by their numbers. Whatever is more is counted. */
export const TOLD_REQUESTS_OF_A_DAY = 500
/** What of a request may be told outside of its area: numbers, days and words of these lists. */
export interface ToldRequest {
  number: number
  what: RequestKind
  laws: readonly RequestLaw[]
  /** Days, such as `2027-01-31`, in the time zone of the area. */
  came: string
  due: string
  /** When the person got an answer. Null: not yet. */
  answered: string | null
  answer: RequestAnswer | null
  /** When nothing of it was open any more. */
  done: string | null
}
/** Of one day: the requests that somebody noted, answered or ended on it, as they stood then. `left`: so many more there were. */
export interface RequestsOfDay {
  list: readonly ToldRequest[]
  left: number
}
