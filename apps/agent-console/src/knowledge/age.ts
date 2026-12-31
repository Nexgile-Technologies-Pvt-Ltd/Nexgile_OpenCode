/**
 * How much the age of a document counts in a search (KNW-9), as a person sets it with a slider: its places, what stands behind each of them, and which day says
 * how old a document is. The Runtime weighs (`packages/agent-spec/src/documents/age.ts`, which the tests compare).
 */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import { isFieldName } from './fields.ts'
import { scoreText } from './score.ts'

type T = Pick<Texts, 't' | 'language'>
export type Age = NonNullable<Answer<'knowledge_bases.settings'>['settings']['age']>
export type DaysOfBase = NonNullable<Answer<'knowledge_bases.days'>['days']>
export type Days = Pick<DaysOfBase, 'documents' | 'changed' | 'made' | 'fields'>
export type AgesOfGroup = Answer<'knowledge_groups.days'>['bases']

export const DAYS = ['changed', 'made', 'field'] as const satisfies ReadonlyArray<Age['day']>
export const AGE_LIMITS = { days: { least: 1, most: 36_500 }, floor: { least: 0.05, most: 0.95 } } as const
/**
 * The places of the slider behind "not at all", from "a little" to "very much". The first and the third are "a little" and "much" of a package. With a year or
 * less, more of what is a little older falls to the lowest weight, which is right only where everything old is wrong.
 */
export const PLACES: ReadonlyArray<Pick<Age, 'days' | 'floor'>> = [
  { days: 730, floor: 0.9 }, { days: 730, floor: 0.6 }, { days: 730, floor: 0.3 }, { days: 400, floor: 0.3 }, { days: 180, floor: 0.3 }, { days: 90, floor: 0.3 }, { days: 30, floor: 0.3 },
]

export interface WrittenAge {
  /** False: the age of a document does not count, and the rest is only what was there before. */
  counts: boolean
  days: string
  floor: string
  day: Age['day']
  field: string
}
export const writtenAge = (age: Age | null): WrittenAge => (age ? { counts: true, days: String(age.days), floor: String(age.floor), day: age.day, field: age.field ?? '' } : { counts: false, days: '730', floor: '0.3', day: 'changed', field: '' })

export interface WrongAge {
  /** The field that gets the focus. */
  at: 'days' | 'floor' | 'field'
  text: TextKey
}
const whole = (text: string): number | null => (/^\d{1,6}$/.test(text.trim()) ? Number(text) : null)
/** `0,3` too, as it is written in German. */
const share = (text: string): number | null => (/^0?[.,]\d{1,4}$/.test(text.trim()) ? Number(`0${text.trim().replace(/^0/, '').replace(',', '.')}`) : null)
const isIn = (value: number | null, { least, most }: { least: number; most: number }): value is number => value !== null && value >= least && value <= most

export function wrongAge({ counts, days, floor, day, field }: WrittenAge): WrongAge | undefined {
  if (!counts) return undefined
  if (!isIn(whole(days), AGE_LIMITS.days)) return { at: 'days', text: 'bases.age.wrong.days' }
  if (!isIn(share(floor), AGE_LIMITS.floor)) return { at: 'floor', text: 'bases.age.wrong.floor' }
  if (day === 'field' && !isFieldName(field.trim())) return { at: 'field', text: 'bases.age.wrong.field' }
}
/** Nothing may be wrong in it. */
export const ageOf = ({ counts, days, floor, day, field }: WrittenAge): Age | null => (counts ? { days: whole(days)!, floor: share(floor)!, day, field: day === 'field' ? field.trim() : null } : null)

const weightAt = (age: number, { days, floor }: Pick<Age, 'days' | 'floor'>): number => Math.max(floor, 0.5 ** (age / days))
/** Days after which two settings are compared: a week, up to four years. */
const AFTER = [7, 30, 90, 180, 365, 730, 1_460]
/** Its place on the slider: 0 is "not at all". Of numbers that somebody has written themselves, the one that counts the most alike. */
export function placeOf(written: WrittenAge): number {
  if (!written.counts) return 0
  const [days, floor] = [whole(written.days), share(written.floor)]
  if (days === null || days === 0 || floor === null) return 1
  const exact = PLACES.findIndex((one) => one.days === days && one.floor === floor)
  if (exact !== -1) return exact + 1
  const away = PLACES.map((one) => AFTER.reduce((sum, age) => sum + Math.abs(weightAt(age, one) - weightAt(age, { days, floor })), 0))
  return away.indexOf(Math.min(...away)) + 1
}
export const isOwnAge = (written: WrittenAge): boolean => written.counts && !PLACES.some(({ days, floor }) => String(days) === written.days.trim() && floor === share(written.floor))
export function atPlace(written: WrittenAge, place: number): WrittenAge {
  const one = PLACES[place - 1]
  return one ? { ...written, counts: true, days: String(one.days), floor: String(one.floor) } : { ...written, counts: false }
}

export const isSameAge = (one: Age | null, other: Age | null): boolean => (one && other ? one.days === other.days && one.floor === other.floor && one.day === other.day && isSameName(one.field ?? '', other.field ?? '') : one === other)
const wordOf = (name: string): string => name.normalize('NFKC').toLowerCase().normalize('NFKC').replace(/\s+/gu, ' ').trim()
/** As the Runtime compares the names of fields. */
export const isSameName = (one: string, other: string): boolean => wordOf(one) === wordOf(other)

/** So many documents have no day by which their age counts. Null: nobody has counted them. */
export function withoutDay({ day, field }: Pick<WrittenAge, 'day' | 'field'>, days: Days | null): number | null {
  if (days === null) return null
  return days.documents - (day === 'field' ? (days.fields.find(({ name }) => isSameName(name, field))?.documents ?? 0) : days[day])
}
/** Of several bases that are searched as one. Null: in none of them somebody has counted. */
export function daysTogether(bases: AgesOfGroup): Days | null {
  const counted = bases.flatMap(({ days }) => (days ? [days] : []))
  if (counted.length === 0) return null
  const fields = new Map<string, number>()
  for (const { name, documents } of counted.flatMap((one) => one.fields)) fields.set(name, (fields.get(name) ?? 0) + documents)
  const sum = (of: 'documents' | 'changed' | 'made'): number => counted.reduce((all, one) => all + one[of], 0)
  return { documents: sum('documents'), changed: sum('changed'), made: sum('made'), fields: [...fields].map(([name, documents]) => ({ name, documents })).toSorted((a, b) => b.documents - a.documents || (a.name < b.name ? -1 : 1)) }
}

/** What is asked beside the settings that hold, so that "not at all" and this one can be compared. `own`: what somebody tries for all bases. */
export const agesToMeasure = (own: Age | null | undefined, bases: AgesOfGroup): Array<Age | null> => (own ? [null, own] : own === undefined && bases.every(({ age }) => age === null) ? [] : [null])

const number = (language: string, value: number): string => new Intl.NumberFormat(language, { maximumFractionDigits: 4 }).format(value)
const byText = ({ t }: Pick<T, 't'>, { day, field }: Pick<Age, 'day' | 'field'>): string => (day === 'field' ? t('bases.age.by.field', { field: visible(field ?? '') }) : t(`bases.age.by.${day}`))
/** `After 400 days half as much, never below 0.3.`, in the two pieces of which the first one is the loud one. */
export const halfText = ({ t, language }: T, { days, floor }: Pick<Age, 'days' | 'floor'>): [after: string, never: string] => [t('bases.age.after', { count: days, days: number(language, days) }), t('bases.age.never', { floor: number(language, floor) })]
/** In one line, beside other settings. */
export const ageText = (texts: T, age: Age | null): string => (age === null ? texts.t('bases.age.not') : texts.t('bases.age.short', { count: age.days, days: number(texts.language, age.days), floor: number(texts.language, age.floor), day: byText(texts, age) }))
/** `× 0.95`, cut like the score that it stands beside: a part that fits wholly has the same two digits in both. */
export const weightText = (texts: Pick<T, 'language'>, weight: number): string => `× ${scoreText(texts, weight)}`
/** What stands beside a part is short, so there 0.99 × 0.79 can seem to make 0.79. In the sentence that explains it, whoever multiplies gets it to a thousandth. */
export function sumTexts({ language }: Pick<T, 'language'>, { fits, weight, score }: { fits: number; weight: number; score: number }): { fits: string; weight: string; score: string } {
  const exact = new Intl.NumberFormat(language, { minimumFractionDigits: 3, maximumFractionDigits: 3 })
  return { fits: exact.format(fits), weight: `× ${exact.format(weight)}`, score: exact.format(score) }
}
