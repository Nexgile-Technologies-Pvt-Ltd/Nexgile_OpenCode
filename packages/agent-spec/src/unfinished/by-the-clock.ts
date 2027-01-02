/**
 * "Your technician comes at 14:00" (docs/agents/unfinished-letters.md#the-time-of-greenwich), and the system says `2027-01-08T14:00:00Z`: in Berlin that is three
 * o'clock. A model copies the digits. With a day nobody sees any time at all: 3 April begins in Berlin at `2027-04-02T22:00:00Z`, and the letter says "2 April".
 * A letter that says by which clock it goes is right, and so is a time that somebody else has written.
 */
import { clockTimesIn, momentBy } from '../claims/clock-times.ts'
import { countedDaysIn } from '../claims/counted-days.ts'
import type { Fact } from '../claims/facts.ts'
import { sentencesOf, type Stretch } from '../claims/sentences.ts'
import { isQuoted } from './gaps.ts'
import type { Moment, SaidThere } from './said-there.ts'

export interface OtherClock extends Stretch {
  kind: 'other_clock'
  /** The moment as it stands in what the writer was given. */
  read: string
  /** By the clock of this place, which stands behind it: `2027-01-08T15:00:00+01:00[Europe/Berlin]`. Of a day without a time the day alone: `2027-04-03[Europe/Berlin]`. */
  is: string
}

interface DayThere extends Stretch {
  days: string[]
}
/** "Opening hours", "on weekdays": what holds for every week is no appointment. */
const EACH = /(?<!\p{L})(?:every|each|daily|weekdays?|mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays|täglich|jeden|jeweils|werktags|(?:mon|diens|donners|frei|sams|sonn)tags|mittwochs|tous les|chaque|todos los|cada|tutti i|ogni|elke|iedere|todos os|codziennie)(?!\p{L})/iu

/** `facts`: of the same text. `today`: the day on which it is written, by the clock of `timeZone`. */
export function byGreenwich(text: string, facts: readonly Fact[], there: SaidThere, timeZone: string, today: string): OtherClock[] {
  const { moments } = there
  if (moments.length === 0) return []
  const dates = facts.filter(({ kind, readings }) => kind === 'date' && readings[0]!.length === 5)
  const days: DayThere[] = [
    ...dates.map((fact) => ({ start: fact.start, end: fact.end, days: daysOf(fact, moments, today) })),
    ...countedDaysIn(text).map(({ start, end, days: count }) => ({ start, end, days: count(today) })),
  ]
  const times = timesOf(text, days, there, timeZone, today)
  const shifted = times.map(({ start, end, moment }): OtherClock => ({ kind: 'other_clock', start, end, read: moment.written, is: `${momentBy(moment.at, timeZone)}[${timeZone}]` }))
  const ofDays = dates.flatMap((fact): OtherClock[] => {
    const { start, end } = fact
    if (isQuoted(text, start, end)) return []
    const meant = daysOf(fact, moments, today)
    const moment = moments.find((one) => one.here.day !== one.day && meant.includes(one.day))
    if (!moment || times.some((one) => one.moment.day === moment.day)) return []
    // another moment is on this day here, or a day without a time is
    if (meant.some((day) => day === today || there.day(day) !== null) || days.some((one) => one.days.includes(moment.here.day))) return []
    if (inPlaces(moment, there).some(({ day }) => day === moment.day)) return []
    return [{ kind: 'other_clock', start, end, read: moment.written, is: `${moment.here.day}[${timeZone}]` }]
  })
  return [...shifted, ...ofDays]
}

/** The times of day of a text that are the digits of a moment, where this clock shows another time. */
function timesOf(text: string, days: readonly DayThere[], there: SaidThere, timeZone: string, today: string): Array<Stretch & { moment: Moment }> {
  const { moments } = there
  if (!moments.some(({ here, time }) => here.time !== time)) return []
  const sentences = sentencesOf(text)
  const clocks = clockTimesIn(text)
  // "14:00 (15:00 in Berlin)"
  const isNamed = ({ at }: Moment): boolean => clocks.some(({ at: times, zones }) => zones?.some((zone) => times.includes(momentBy(at, zone).slice(11, 16))))
  const all = clocks.flatMap(({ start, end, at, zones }) => {
    if (zones !== null || isQuoted(text, start, end)) return []
    const sentence = sentences.find((one) => one.start <= start && start < one.end) ?? { start: 0, end: text.length }
    if (EACH.test(text.slice(sentence.start, sentence.end))) return []
    const beside = days.filter((one) => one.start >= sentence.start && one.start < sentence.end)
    const near = beside.length > 0 ? beside.flatMap((one) => one.days) : (days.findLast((one) => one.end <= start)?.days ?? null)
    // without a day it is about something that is still to come: what a log says of yesterday is no appointment
    const isNear = (day: string): boolean => (near === null ? day >= today : near.includes(day))
    return [{ start, end, at, isNear }]
  })
  const isMeant = ({ at, isNear }: (typeof all)[number]): boolean => moments.some(({ here }) => at.includes(here.time) && isNear(here.day))
  const isRight = ({ at, isNear }: (typeof all)[number], moment: Moment): boolean =>
    at.some((time) => there.isSaid(time) || [moment.day, moment.here.day].some((day) => isNear(day) && there.isShown(day, time))) ||
    inPlaces(moment, there).some(({ time }) => at.includes(time))
  const suspects = all.flatMap((one) => {
    const moment = moments.find(({ time, day, here }) => time !== here.time && one.at.includes(time) && !one.at.includes(here.time) && (one.isNear(day) || one.isNear(here.day)))
    return moment && !isNamed(moment) && !isRight(one, moment) ? [{ ...one, moment }] : []
  })
  // of "14:00 to 15:00" the second one is right by chance: here the first appointment is at three
  const isMoved = suspects.length > all.filter(isMeant).length
  return suspects.filter((one) => isMoved || !isMeant(one)).filter(({ moment }) => isMoved || !all.some(({ at }) => at.includes(moment.here.time)))
}

/** What a day of a text can be. Without its year it is the one of a moment that is so. */
function daysOf({ readings, year }: Fact, moments: readonly Moment[], today: string): string[] {
  return readings.flatMap((reading) => (year !== undefined ? [`${year}-${reading}`] : [...new Set([...moments.flatMap(({ day, here }) => [day.slice(0, 4), here.day.slice(0, 4)]), today.slice(0, 4)])].map((one) => `${one}-${reading}`)))
}

const placed = new Map<string, boolean>()
function isPlace(zone: string): boolean {
  let is = placed.get(zone)
  if (is === undefined) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone })
      is = true
    } catch {
      is = false
    }
    if (placed.size < 1_000) placed.set(zone, is)
  }
  return is
}
/** What the clocks show in the places that stand there, such as the `timeZone` of an appointment in London. */
const inPlaces = ({ at }: Moment, { zones }: SaidThere): Array<{ day: string; time: string }> =>
  [...zones].filter(isPlace).map((zone) => momentBy(at, zone)).map((shown) => ({ day: shown.slice(0, 10), time: shown.slice(11, 16) }))
