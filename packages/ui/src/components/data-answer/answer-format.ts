/** How the numbers of an answer to a question about data are written, and which kind of chart shows them (WIS-5). */
import type { AnswerPoints } from '@nexgile/shared/databases/answer'
import { isInTime } from '@nexgile/shared/databases/answer-words'

export { changeOf, checkOf, countedOnce, isInTime, isPercent, isSafe, lineName, notTakenInWords, numberInWords, olderInWords, otherOf, periodInWords, priceInWords, sizeInWords, unitBeside, untilInWords, withNames } from '@nexgile/shared/databases/answer-words'

/** At most this many stand beside each other as columns with their numbers above. */
export const COLUMNS_AT_MOST = 12
const CHAR = 7
const GAP = 14
export type ChartForm = 'columns' | 'bars' | 'line' | 'several'
/** Columns where each has room for its number and its name, a line for a long time, and else one bar under the other, which are read whatever their number. */
export function formOf(points: AnswerPoints, row: 'first' | 'last' | 'all', width: number, written: readonly string[]): ChartForm {
  if (points.series.length > 1) return 'several'
  const values = points.series[0]!.values
  const longest = Math.max(...points.labels.map((label) => label.length), ...written.map((text) => text.length))
  const hasRoom = width >= points.labels.length * (longest * CHAR + GAP)
  if (points.labels.length <= COLUMNS_AT_MOST && hasRoom && values.every((value) => value === null || Number(value) >= 0)) return 'columns'
  return points.labels.length > COLUMNS_AT_MOST && isInTime(points, row) ? 'line' : 'bars'
}

export const dayOf = (iso: string, language: string): string => new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(new Date(iso))

export const isToday = (iso: string, now: Date = new Date()): boolean => new Date(iso).toDateString() === now.toDateString()

/** "00:04 today", or the day with its time. */
export function timeOfDay(iso: string, language: string, t: (key: string, values: Record<string, string>) => string, now: Date = new Date()): string {
  return isToday(iso, now) ? t('dataAnswer.from.today', { time: new Intl.DateTimeFormat(language, { timeStyle: 'short' }).format(new Date(iso)) })
    : new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
}
