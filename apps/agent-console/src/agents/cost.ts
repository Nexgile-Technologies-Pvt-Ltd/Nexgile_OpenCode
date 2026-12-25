/** What the page Cost computes: which days somebody asks for, and the lines of its chart. Days are texts such as `2026-12-25`, in the time zone of the area. */
import type { Answer } from '../api/client.ts'

export type Costs = Answer<'costs.list'>
export type Cost = Costs['total']

/** As the Runtime has it: more days than these it does not add up at once. */
export const MOST_DAYS = 92
/** The last … days, today with them. */
export const CHOICES = [1, 7, 30, 90] as const
const USUAL = 7
const DAY_MS = 86_400_000

export interface Period {
  from: string
  to: string
  /** The choice that these days are. Null: the person wrote them. */
  choice: (typeof CHOICES)[number] | null
}

export const daysLater = (day: string, count: number): string => new Date(Date.parse(day) + count * DAY_MS).toISOString().slice(0, 10)

const lengthOf = (from: string, to: string): number => (Date.parse(to) - Date.parse(from)) / DAY_MS + 1

/** Every day of it, also those on which nothing was spent. */
export const daysOf = ({ from, to }: Pick<Period, 'from' | 'to'>): string[] => Array.from({ length: lengthOf(from, to) }, (_, index) => daysLater(from, index))

const dayOf = (text: string | null): string | null => {
  if (text === null || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return null
  const at = Date.parse(text)
  return !Number.isNaN(at) && new Date(at).toISOString().startsWith(text) ? text : null
}

/** The days in the address: `?days=30`, which goes on with the calendar, or `?from=2026-12-01&to=2026-12-24`. What cannot be read is as if it were not there. */
export function periodOf(asked: URLSearchParams, today: string): Period | 'order' | 'long' {
  const [first, last] = [dayOf(asked.get('from')), dayOf(asked.get('to'))]
  if (first === null && last === null) {
    const choice = CHOICES.find((days) => String(days) === asked.get('days')) ?? USUAL
    return { from: daysLater(today, 1 - choice), to: today, choice }
  }
  const to = last ?? today
  const from = first ?? to
  const length = lengthOf(from, to)
  if (length < 1) return 'order'
  if (length > MOST_DAYS) return 'long'
  return { from, to, choice: (to === today && CHOICES.find((days) => days === length)) || null }
}

/** Round amounts for the lines of a chart, from nothing up to one that is not below `most`: 0, 0.5, 1, 1.5 for 1.3. */
export function linesFor(most: number): number[] {
  if (!(most > 0)) return [0]
  const rough = most / 3
  const unit = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].find((times) => times * unit >= rough * (1 - 1e-9))! * unit
  const count = Math.ceil(most / step - 1e-9)
  return Array.from({ length: count + 1 }, (_, index) => Number((index * step).toPrecision(12)))
}
