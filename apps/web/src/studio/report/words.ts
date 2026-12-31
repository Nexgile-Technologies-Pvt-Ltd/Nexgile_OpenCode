/** The words that the reports for any days share: days, weeks, changes and what somebody looks for. */
import type { TFunction } from 'i18next'
import { activeLanguage, dateTimeFormat, formatDay, formatMonth, formatNumber, numberFormat } from '../../format'
import type { Named, ReportLine } from './ReportTable'

/** `1 – 30 Nov 2026`, and one day alone. */
export const daysWords = ({ from, to }: { from: string; to: string }): string => dateTimeFormat(activeLanguage(), { dateStyle: 'medium', timeZone: 'UTC' }).formatRange(Date.parse(from), Date.parse(to))
/** The number of a week as calendars have it (ISO 8601), from its Monday: the week with the first Thursday of a year is its first one, so some years have 53. */
export function weekOf(monday: string): number {
  const thursday = Date.parse(monday) + 3 * 86_400_000
  return Math.floor((thursday - Date.UTC(new Date(thursday).getUTCFullYear(), 0, 1)) / (7 * 86_400_000)) + 1
}
/** A day, a week or a month, and from when a week is. */
export function timeWords(t: TFunction, { by, at }: { by: 'day' | 'week' | 'month'; at: string }): [name: string, of?: string] {
  if (by === 'month') return [formatMonth(at)]
  if (by === 'week') return [t('studio.use.week', { number: formatNumber(weekOf(at)) }), t('studio.use.week.from', { day: formatDay(at) })]
  return [dateTimeFormat(activeLanguage(), { weekday: 'short', dateStyle: undefined, day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(Date.parse(at))]
}

/** `+12%`, `−100%`, or that there was nothing then. */
export const changeOf = (t: TFunction, now: number, then: number): string =>
  then === 0 ? t('studio.use.new') : numberFormat(activeLanguage(), { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' }).format((now - then) / then).replace('-', '−')

/** `Cost centre, then Agent` */
export const groupedWords = <By extends string>(t: TFunction, { by, then }: { by: By; then: By | null }, byWords: (t: TFunction, by: By) => string): string =>
  then === null ? byWords(t, by) : t('studio.use.grouped', { by: byWords(t, by), then: byWords(t, then) })

const folded = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
/** What somebody looks for can be the line, or something in it. */
export function linesWith<Key, Sums>(lines: ReadonlyArray<ReportLine<Key, Sums>>, search: string, nameOf: (about: Key) => Named): ReadonlyArray<ReportLine<Key, Sums>> {
  const wanted = folded(search.trim())
  if (wanted === '') return lines
  const has = ({ key }: { key: Key }): boolean => {
    const { name, of } = nameOf(key)
    return folded(`${name} ${of}`).includes(wanted)
  }
  return lines.flatMap((line) => {
    if (has(line)) return [line]
    const within = line.lines.filter(has)
    return within.length > 0 ? [{ ...line, lines: within, moreLines: 0 }] : []
  })
}
