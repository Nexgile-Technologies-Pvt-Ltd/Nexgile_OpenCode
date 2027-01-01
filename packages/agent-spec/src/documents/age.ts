/**
 * How much the age of a document counts in a search (KNW-9, docs/agents/knowledge-bases.md): of two parts that fit alike, the one of the newer document
 * comes first. A knowledge base says it in its settings, and a read of a package for one search. Pure: whoever asks says which day it is.
 */
import type { SearchAge } from '../schema/index.ts'
import { comparable } from './fields.ts'

/** Which day of a document counts: when it was changed, when it was made, or a field of it, such as "valid from". */
export const AGE_DAYS = ['changed', 'made', 'field'] as const
export type AgeDay = (typeof AGE_DAYS)[number]

export interface AgeSetting {
  /** After so many days, a document counts half as much. */
  days: number
  /** However old it is, it counts at least so much, from 0 to 1: a very good old document still stands before a bad new one. */
  floor: number
  day: AgeDay
  /** Only for the day `field`: its name. */
  field: string | null
}

export const AGE_LIMITS = { days: { least: 1, most: 36_500 }, floor: { least: 0.05, most: 0.95 } } as const
/**
 * What the words of a package and of the Console stand for. Measured (docs/agents/search.md): "a little" takes none of 60 answers down that have nothing to
 * do with an age, and with "much" the new text stands first in 38 of 40 pairs of an old and a new one. A shorter time is for what is old after some months.
 */
export const AGE_WORDS = { a_little: { days: 730, floor: 0.9 }, much: { days: 730, floor: 0.3 } } as const satisfies Record<string, Pick<AgeSetting, 'days' | 'floor'>>
/** For an own number of days, when nobody says another one. */
export const USUAL_FLOOR = 0.3

const DAY = /^\d{4}-\d{2}-\d{2}(?=t| |$)/
/** The day with which a text begins, as 2027-01-31. Null: there is none, as in "31 January", or the calendar has no such day. */
export function dayAt(text: string): string | null {
  const [day] = DAY.exec(comparable(text)) ?? []
  if (day === undefined) return null
  const at = new Date(`${day}T00:00:00Z`)
  return Number.isFinite(at.getTime()) && at.toISOString().startsWith(day) ? day : null
}

/** The newest day of a field that has come. When none has, the next one that will. Null: no day stands in it. */
export function dayOfField(values: readonly string[], today: string): string | null {
  const days = values.flatMap((value) => dayAt(value) ?? []).sort()
  return days.findLast((day) => day <= today) ?? days[0] ?? null
}

/** Of what is written in the fields of a document, those of this name. "Valid From" is "valid from". */
export const valuesOfField = (fields: Readonly<Record<string, readonly string[]>>, name: string): string[] => Object.entries(fields).flatMap(([one, values]) => (comparable(one) === comparable(name) ? values : []))

const daysFrom = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)

/**
 * How much a document of this day counts on another one, from the floor to 1. One without a day is neither new nor old: it counts as much as what lies in the
 * middle. One whose day is still to come is not new before that day, and until then counts as the oldest one does.
 */
export function weightAt(day: string | null, today: string, { days, floor }: Pick<AgeSetting, 'days' | 'floor'>): number {
  if (day === null) return (1 + floor) / 2
  const age = daysFrom(day, today)
  return age < 0 ? floor : Math.max(floor, 0.5 ** (age / days))
}

/** What the read of a package says of it for one search. What it leaves out of the day is as in the settings of the base. Null: the age does not count. */
export function ageAsked(asked: SearchAge | undefined, base: AgeSetting | null): AgeSetting | null {
  if (asked === undefined) return base
  if (asked.counts === 'not_at_all') return null
  const much = asked.counts === undefined ? { days: asked.half_after_days!, floor: asked.never_below ?? USUAL_FLOOR } : AGE_WORDS[asked.counts]
  const which = asked.field !== undefined ? { day: 'field' as const, field: asked.field } : asked.day !== undefined ? { day: asked.day, field: null } : { day: base?.day ?? 'changed', field: base?.field ?? null }
  return { ...much, ...which }
}

/** The same the other way round: the settings of a base as a read of a package would write them. */
export const askedAs = (age: AgeSetting | null): SearchAge =>
  age === null ? { counts: 'not_at_all' } : { half_after_days: age.days, never_below: age.floor, ...(age.day === 'field' ? { field: age.field! } : { day: age.day }) }
