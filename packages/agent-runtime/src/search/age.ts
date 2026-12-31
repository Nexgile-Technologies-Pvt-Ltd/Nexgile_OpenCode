/**
 * How the age of a document counts in one search (KNW-9, docs/agents/knowledge-bases.md): which day it has, and what is known without looking at any of the
 * old ones. How much a day counts for stands in the package format (`weightAt`), where the test of a package without a database finds it, too.
 */
import { type AgeSetting, comparable, dayAt, dayOfField, valuesOfField, weightAt } from '@nexgile/agent-spec/documents'
import { dayAfter, dayOf } from '../ledger/index.ts'
import type { FieldsWhere, FoundDocumentRow } from '../store/index.ts'

export interface HowAge extends AgeSetting {
  /** The day of the search, in the time zone of the area. */
  today: string
  timeZone: string
}

/** `weight`: from the lowest one that the settings let count to 1. `day`: null when the document has none. `since`: the same day, and empty also when it is still to come. */
export type Weighed = NonNullable<FoundDocumentRow['weighed']>
/** What the age of its document made of a part. */
export interface Aged extends Weighed {
  /** How well the part fits by its place, from 0 to 1. Its score is this one times the weight. */
  fits: number
  /** Its place before the age counted, from 1. */
  place: number
  /** It has a code of the question, and comes before all others whatever its age. */
  isFirst: boolean
}

type OfDocument = Pick<FoundDocumentRow, 'about' | 'fields'>

/** Somebody has given a day, and no hour: it is that day everywhere. */
const ONLY_DAY = /T00:00:00(\.0+)?Z$/

export function dayOfDocument({ about, fields = {} }: OfDocument, { day, field, today, timeZone }: Omit<HowAge, 'days' | 'floor'>): string | null {
  if (day === 'field') return field === null ? null : dayOfField(valuesOfField(fields, field), today)
  const at = day === 'made' ? about.madeAt : about.changedAt
  if (typeof at !== 'string' || !Number.isFinite(Date.parse(at))) return null
  const its = dayAt(ONLY_DAY.test(at) ? at : dayOf(new Date(at), timeZone))
  // where the sun has risen already, somebody has written it "tomorrow". It is as new as can be
  return its === dayAfter(today, 1) ? today : its
}

export const weightOf = (of: OfDocument, age: HowAge): Weighed => {
  const day = dayOfDocument(of, age)
  return { day, weight: weightAt(day, age.today, age), since: day !== null && day <= age.today ? day : '' }
}
/** Which of two is newer, also when both are so old that they count the same. */
export const isNewer = (one: Weighed | undefined, than: Weighed | undefined): boolean => (one?.weight ?? 1) > (than?.weight ?? 1) || ((one?.weight ?? 1) === (than?.weight ?? 1) && (one?.since ?? '') > (than?.since ?? ''))
interface Worth {
  score: number
  isFirst?: boolean
  aged?: Weighed
}
/** The best first. Of two that are worth the same, the newer one, and else the one that stood higher before. */
export const bestAndNewest = (a: Worth, b: Worth): number => Number(b.isFirst ?? false) - Number(a.isFirst ?? false) || b.score - a.score || Number(isNewer(b.aged, a.aged)) - Number(isNewer(a.aged, b.aged))
/** Of documents with the same text, the one that counts the most: a text that somebody has brought again is as new as its newest document. Of two, the first. */
export const newestOf = (documents: readonly FoundDocumentRow[]): FoundDocumentRow => documents.reduce((best, one) => (isNewer(one.weighed, best.weighed) ? one : best))

type Part = { document: string; of: FoundDocumentRow; score: number; aged?: Aged }
/** Another document with the same text stands for a part, because this one may not see the one that did. So nothing says any more how new that one was. */
export const standsFor = <P extends Part>(part: P, of: FoundDocumentRow): P => ({
  ...part, of, document: of.id, ...(part.aged && of.weighed && of.id !== part.of.id && { score: part.aged.fits * of.weighed.weight, aged: { ...part.aged, ...of.weighed } }),
})
/** After some of the parts have another document. */
export const againByAge = <P extends Part>(parts: readonly P[]): P[] => (parts.every(({ aged }) => aged) ? parts.map((part) => ({ part, score: part.score, aged: part.aged!, isFirst: part.aged!.isFirst })).sort(bestAndNewest).map(({ part }) => part) : [...parts])

/**
 * Only documents that count more than the lowest weight. All others count the same, so the best ones of them are among the best ones of all, and these two
 * together are all that can stand high: also where nine of ten parts are old, and the old ones fit a little better.
 */
export function notYetOld({ days, floor, day, field, today }: HowAge): FieldsWhere {
  const from = dayAfter(today, -Math.ceil(days * Math.log2(1 / floor)))
  if (day !== 'field') return [{ field: day, is: 'day_from', values: [dayAfter(from, -1)], orEmpty: false }]
  return field === null ? [] : [{ field: comparable(field), is: 'at_least', values: [from], orEmpty: false }, { field: comparable(field), is: 'at_most', values: [today], orEmpty: false }]
}
