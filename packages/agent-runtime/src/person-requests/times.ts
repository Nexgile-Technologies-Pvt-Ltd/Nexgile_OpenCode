/**
 * By when a person has to get an answer (GRD-2, docs/agents/requests-of-people.md). Each law says its own time, and when several hold, the earliest day
 * counts. The days are those of the calendar, without a time of the day, so that no time zone moves them.
 */
import type { RequestKind, RequestLaw } from '@nexgile/agent-spec/content-rules'
import { holidaysOf } from '../schedules/index.ts'

/** `2027-01-31`. */
export type Day = string
type Span = { days: number } | { months: number } | { workingDays: number }
interface TimeOfLaw {
  /** Where the law says it. */
  place: string
  within: Span
  /** Once longer, counted from the day it came, when the person hears in the first time why. `open`: the law names no end, and the person hears by when. */
  more?: Span | 'open'
}

const DAY_MS = 86_400_000
const at = (day: Day): number => Date.parse(`${day}T00:00:00Z`)
const dayOf = (ms: number): Day => new Date(ms).toISOString().slice(0, 10)
export const isDay = (text: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(at(text)) && dayOf(at(text)) === text

const MONTH: TimeOfLaw = { place: 'GDPR, Article 12(3)', within: { months: 1 }, more: { months: 3 } }
const DAYS_45: TimeOfLaw = { place: 'CCPA, 1798.130(a)(2) and 7021(b)', within: { days: 45 }, more: { days: 90 } }
const inWorkingDays = (place: string, workingDays: number): TimeOfLaw => ({ place, within: { workingDays } })
const APP_30 = (place: string): TimeOfLaw => ({ place, within: { days: 30 }, more: 'open' })
const PDPA_30: TimeOfLaw = { place: 'PDPA Singapore, sections 21 and 22, and its regulations of 2021', within: { days: 30 }, more: 'open' }

/** The times that each law names. A kind that is not here is no right in that law. */
export const REQUEST_TIMES: Readonly<Record<RequestLaw, Partial<Record<RequestKind, TimeOfLaw>>>> = {
  gdpr: { know: MONTH, copy: MONTH, correct: MONTH, delete: MONTH, limit: MONTH, no_sale: MONTH, no_automation: MONTH, explain: MONTH },
  ccpa: {
    know: DAYS_45, copy: DAYS_45, correct: DAYS_45, delete: DAYS_45, explain: DAYS_45,
    no_sale: inWorkingDays('CCPA, 7026(f)', 15), limit: inWorkingDays('CCPA, 7027(g)', 15), no_automation: inWorkingDays('CCPA, 7221', 15),
  },
  // the act says "as soon as reasonably possible" for whoever takes back their yes, and the commission counts ten working days as usual
  'pdpa-sg': { know: PDPA_30, copy: PDPA_30, correct: PDPA_30, limit: inWorkingDays('PDPA Singapore, section 16', 10), no_sale: inWorkingDays('PDPA Singapore, section 16', 10) },
  // an office has 30 days, and a company "a reasonable time", which the commissioner takes for the same. For advertising it is "a reasonable time" too
  'privacy-au': {
    know: APP_30('Privacy Act, Australia, APP 12.4'), copy: APP_30('Privacy Act, Australia, APP 12.4'), correct: APP_30('Privacy Act, Australia, APP 13.5'), no_sale: APP_30('Privacy Act, Australia, APP 7.7'),
  },
  hipaa: {
    know: { place: 'HIPAA, 164.524(b)(2)', within: { days: 30 }, more: { days: 60 } }, copy: { place: 'HIPAA, 164.524(b)(2)', within: { days: 30 }, more: { days: 60 } },
    correct: { place: 'HIPAA, 164.526(b)(2)', within: { days: 60 }, more: { days: 90 } },
  },
}
/** Our own goal where none of the laws names a time. */
const OWN_GOAL: Span = { days: 30 }
/** California wants the person to hear within ten working days that their request has come (7021(a)). */
const HEARD_WITHIN = 10
const HEARD: ReadonlySet<RequestKind> = new Set(['know', 'copy', 'correct', 'delete', 'explain'])
/** Of a law without an end for the longer time: nobody plans further than this. */
const OPEN_DAYS = 365

/** The holidays that are known here, by the time zone of an area: those of the whole country, because nobody has said in which part of it the area is. */
const PLACE_OF_ZONE: Readonly<Record<string, string>> = {
  'Europe/Berlin': 'de', 'Europe/Busingen': 'de', 'Europe/Vienna': 'at', 'Europe/Zurich': 'ch', 'Europe/Brussels': 'be', 'Europe/Prague': 'cz', 'Europe/Copenhagen': 'dk', 'Europe/Madrid': 'es', 'Europe/Helsinki': 'fi',
  'Europe/Paris': 'fr', 'Europe/London': 'gb', 'Europe/Dublin': 'ie', 'Europe/Rome': 'it', 'Europe/Luxembourg': 'lu', 'Europe/Amsterdam': 'nl', 'Europe/Oslo': 'no', 'Europe/Warsaw': 'pl', 'Europe/Lisbon': 'pt', 'Europe/Stockholm': 'se',
}
/** Null: only weekends are known there. */
export const holidayPlaceOf = (law: RequestLaw | null, timeZone: string): string | null =>
  law === 'ccpa' || law === 'hipaa' ? 'us' : law === 'pdpa-sg' || law === 'privacy-au' ? null : (PLACE_OF_ZONE[timeZone] ?? null)

export function isWorkingDay(day: Day, place: string | null): boolean {
  const weekday = new Date(at(day)).getUTCDay()
  return weekday !== 0 && weekday !== 6 && (place === null || !holidaysOf(place, Number(day.slice(0, 4))).includes(day))
}

function addTo(day: Day, span: Span, place: string | null): Day {
  if ('days' in span) return dayOf(at(day) + span.days * DAY_MS)
  if ('months' in span) {
    const date = new Date(at(day))
    // the month after 31 January ends on its own last day
    const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + span.months + 1, 0))
    return dayOf(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(date.getUTCDate(), last.getUTCDate())))
  }
  let now = day
  for (let left = span.workingDays; left > 0; ) {
    now = dayOf(at(now) + DAY_MS)
    if (isWorkingDay(now, place)) left--
  }
  return now
}

export interface DueOfLaw {
  /** Null: no law names a time, and this is our own goal. */
  law: RequestLaw | null
  place: string | null
  due: Day
  /** The last day of the longer time. Null: there is none. */
  more: Day | null
}
/** What each of these laws says about such a request, the earliest day first. Laws that do not know this right are not here. */
export function duesOf(laws: readonly RequestLaw[], what: RequestKind, came: Day, timeZone: string): DueOfLaw[] {
  const dues = laws.flatMap((law): DueOfLaw[] => {
    // one that only a newer version of the Runtime knows says nothing here
    const time = (REQUEST_TIMES as Partial<typeof REQUEST_TIMES>)[law]?.[what]
    if (!time) return []
    const place = holidayPlaceOf(law, timeZone)
    return [{ law, place: time.place, due: addTo(came, time.within, place), more: !time.more ? null : time.more === 'open' ? addTo(came, { days: OPEN_DAYS }, null) : addTo(came, time.more, place) }]
  })
  return dues.length > 0 ? dues.toSorted((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0)) : [{ law: null, place: null, due: addTo(came, OWN_GOAL, null), more: addTo(came, { days: OPEN_DAYS }, null) }]
}

/** The last day to which it can be put off once: no law that holds may be broken by it. Null: it cannot. */
export function latestOf(dues: readonly DueOfLaw[]): Day | null {
  const latest = dues.map(({ due, more }) => more ?? due).reduce((a, b) => (b < a ? b : a))
  return latest > dues[0]!.due ? latest : null
}

/** When an answer has to go out so that somebody is there for it: the day itself, or the last working day before. */
export function sendBy(due: Day, law: RequestLaw | null, timeZone: string): Day {
  const place = holidayPlaceOf(law, timeZone)
  let day = due
  while (!isWorkingDay(day, place)) day = dayOf(at(day) - DAY_MS)
  return day
}

/** By when the person has to hear that their request has come. Null: none of the laws asks for it. */
export const heardBy = (laws: readonly RequestLaw[], what: RequestKind, came: Day): Day | null => (laws.includes('ccpa') && HEARD.has(what) ? addTo(came, { workingDays: HEARD_WITHIN }, 'us') : null)

/** The day that it is in the area. */
export const todayIn = (timeZone: string, now: Date): Day => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
