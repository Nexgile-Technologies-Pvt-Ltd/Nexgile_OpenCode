/**
 * The days on which a company works, in the language of whoever reads: "Monday – Friday, without public holidays (Germany, Berlin)". They stand in the company map, in what has changed in it, and beside an
 * answer that counts them. Browser-safe: no Node imports.
 */
type Translate = (key: string, values: Record<string, string>) => string

const WEEK = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
/** 1 January 2024 was a Monday. */
const dayAt = (index: number): number => Date.UTC(2024, 0, 1 + index)
const isWeekday = (day: string): day is (typeof WEEK)[number] => (WEEK as readonly string[]).includes(day)
export const weekdayInWords = (day: string, language: string, weekday: 'long' | 'short' = 'long'): string =>
  isWeekday(day) ? new Intl.DateTimeFormat(language, { weekday, timeZone: 'UTC' }).format(dayAt(WEEK.indexOf(day))) : day

/** `Monday – Friday`, or `Monday – Thursday and Saturday`. */
export function weekInWords(days: readonly string[], language: string): string {
  const format = new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' })
  const runs: number[][] = []
  for (const index of WEEK.keys()) {
    if (!days.includes(WEEK[index]!)) continue
    const last = runs.at(-1)
    if (last?.at(-1) === index - 1) last.push(index)
    else runs.push([index])
  }
  return new Intl.ListFormat(language).format(runs.flatMap((run) => (run.length > 2 ? [format.formatRange(dayAt(run[0]!), dayAt(run.at(-1)!))] : run.map((index) => format.format(dayAt(index))))))
}

/** `Deutschland, Berlin` for `de-be`. `region`: what the region is called, and without it its code stands there. */
export function holidayPlaceInWords(id: string, language: string, region?: string): string {
  const [country = '', part] = id.split('-')
  const name = /^[a-z]{2}$/.test(country) ? (new Intl.DisplayNames(language, { type: 'region' }).of(country.toUpperCase()) ?? country) : country
  return part === undefined ? name : region === undefined ? `${name} (${id})` : `${name}, ${region}`
}

export interface DaysOfWork {
  week: readonly string[]
  /** The place whose public holidays are no working days, as it is called. */
  holidays: string | null
  /** More days on which nobody works, in words: null where there are none, and empty where nobody says which. */
  closed: readonly string[] | null
}
export function workingDaysInWords({ week, holidays, closed }: DaysOfWork, language: string, t: Translate): string {
  const days = weekInWords(week, language)
  const without = [
    ...(holidays === null ? [] : [t('dataAnswer.days.holidays', { place: holidays })]),
    ...(closed === null ? [] : [closed.length === 0 ? t('dataAnswer.days.closed', {}) : t('dataAnswer.days.closedOn', { days: new Intl.ListFormat(language).format(closed) })]),
  ]
  return without.length === 0 ? days : t('dataAnswer.days.without', { days, without: new Intl.ListFormat(language).format(without) })
}
