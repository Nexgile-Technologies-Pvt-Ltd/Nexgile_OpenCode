/** Whether a number has months (#2462): each sum in it has a day, and all of them begin by the same clock. */
import { dayMoved, unitAround, type PeriodUnit } from '../../asked/periods.ts'
import { parseDay } from '../../expr/dates.ts'
import type { PackageNumber } from '../../schema/numbers.ts'
import { LENGTH_OF_TIME } from '../../schema/values.ts'
import type { FieldAt, NumberPart } from './number.ts'
import type { MapForReach } from './reach.ts'
import type { DaySpan, DaySplit, WantedOf } from './wanted.ts'

const own = <T>(record: Readonly<Record<string, T>>, id: string): T | undefined => (Object.hasOwn(record, id) ? record[id] : undefined)

/**
 * Null: it has. A letter of 23:30 by the clock of London is one of the next month in Berlin. So two sums are put side by side by months only when both say by which clock a day begins, and it is the
 * same one. A column with days alone has no clock: it is the day that somebody wrote down. A single sum has the clock of its table, as ever.
 */
export function whyNoDays(map: MapForReach & { numbers: Readonly<Record<string, Pick<PackageNumber, 'title'>>> }, parts: readonly { number: string; day: FieldAt | null }[]): string | null {
  const without = parts.find(({ day }) => day === null)
  if (without) return `Nobody has said on which day a row of "${own(map.numbers, without.number)?.title ?? without.number}" counts, so there are no months of it. Write "day" into its file.`
  const days = [...new Map(parts.map(({ day }) => [`${day!.object}\n${day!.field}`, day!])).values()]
  if (days.length < 2) return null
  const times = days.flatMap(({ object: id, field }) => {
    const object = own(map.objects, id)
    const schema = object && own(object.fields, field)
    return object && schema?.type === 'string' && schema.format === 'date-time' ? [{ id, title: object.title, zone: object.questions?.time_zone }] : []
  })
  const silent = times.find(({ zone }) => zone === undefined)
  if (silent) return `"${silent.title}" has times, and nobody has said by which clock a day begins there. So its months are not the ones of the other sums in this number. Write "time_zone" under "questions" of ontology/objects/${silent.id}.yaml.`
  const [first] = times
  const other = times.find(({ zone }) => zone !== first!.zone)
  return other ? `A day of "${first!.title}" begins by the clock of ${first!.zone}, and one of "${other.title}" by the clock of ${other.zone}. So their months are not the same time. Write the same "time_zone" into both of their files.` : null
}

type LooksBack = Pick<NumberPart, 'looksBack'>
/** Each line is a question of its own to the source: a year of months. */
export const MOST_LINES_BACK = 12

/** `90 days` up to this one, which is the last of them. A month up to the 28th of February is that February, and a year up to it begins on the first of March also where the 29th is still to come. */
export function backFrom(length: string, to: string): DaySpan {
  const [, count, unit] = LENGTH_OF_TIME.exec(length)!
  const before = (day: string | null): string | null => day && dayMoved(day, unit as PeriodUnit, -Number(count))
  // months are not all as long: the two ways to count differ at their ends, and the shorter one has no day twice
  const [whole, same] = [before(dayMoved(to, 'day', 1)), before(to)]
  // no calendar goes so far
  if (whole === null || same === null) return { from: '0001-01-01', to }
  const next = dayMoved(same, 'day', 1)!
  return { from: whole > next ? whole : next, to }
}
/** Of a time that is not over yet nobody knows the last day, so it ends today. */
const endOf = ({ from, to }: DaySpan, today: string): string => (from <= today && today < to ? today : to)
/** The days on which the rows of a sum count, when somebody asks for these. Without any, one that looks back does so from today. */
export function daysOfPart({ looksBack }: LooksBack, days: readonly DaySpan[] | null, today: string): readonly DaySpan[] | null {
  return looksBack === undefined ? days : (days ?? [{ from: today, to: today }]).map((span) => backFrom(looksBack, endOf(span, today)))
}
/**
 * The months, or other spans, of a sum that looks back, each with the day from which it does: the last one of the month. An order of October counts for October, November and December, so no source can
 * group its rows by months: each line is asked for by itself. Null: it does not look back, or nobody wants it by time. One more than there may be stands for all others.
 */
export function linesBack({ looksBack }: LooksBack, { day, days }: Pick<WantedOf, 'day' | 'days'>, today: string): { word: string; to: string }[] | null {
  if (looksBack === undefined || day === null) return null
  const lines = new Map<string, string>()
  for (const span of days ?? []) {
    const last = endOf(span, today)
    for (let at: string | null = span.from; at !== null && at <= last && lines.size <= MOST_LINES_BACK;) {
      const whole: string = unitAround(at, day)?.to ?? last
      const [word, to] = [wordOfDay(at, day), whole < last ? whole : last]
      if ((lines.get(word) ?? '') < to) lines.set(word, to)
      at = dayMoved(whole, 'day', 1)
    }
  }
  return [...lines].map(([word, to]) => ({ word, to }))
}
/** As a source writes the span in which a day lies: `2026`, `2026-Q4`, `2026-10`, `2026-W41`, `2026-10-05`. */
function wordOfDay(day: string, split: DaySplit): string {
  const year = day.slice(0, 4)
  switch (split) {
    case 'year': return year
    case 'quarter': return `${year}-Q${Math.ceil(Number(day.slice(5, 7)) / 3)}`
    case 'month': return day.slice(0, 7)
    case 'week': {
      // a week belongs to the year in which its Thursday lies
      const thursday = dayMoved(unitAround(day, 'week')!.from, 'day', 3)!
      return `${thursday.slice(0, 4)}-W${String(Math.floor((parseDay(thursday)! - parseDay(`${thursday.slice(0, 4)}-01-01`)!) / 7) + 1).padStart(2, '0')}`
    }
    default: return day
  }
}
