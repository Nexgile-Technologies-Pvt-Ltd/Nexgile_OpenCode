/** How the numbers of an answer to a question about data are written, and which kind of chart shows them (WIS-5). */
import type { AnswerPoints } from '@nexgile/shared/databases/answer'

export { changeOf, isPercent, isSafe, numberInWords, priceInWords, sizeInWords, unitBeside } from '@nexgile/shared/databases/answer-words'

const DATE = /^\d{4}(?:-(?:\d{2}|W\d{1,2}|Q\d))?(?:-\d{2})?(?:[ T]\d{2}:\d{2}.*)?$|^(?:W|KW|CW|Q|S)\s?\d{1,2}\b/i
/** Whether the rows are one time after the other, so that a line between them says something. */
export const isInTime = (points: AnswerPoints, row: 'first' | 'last' | 'all'): boolean => points.labels.length > 1 && (row !== 'all' || points.labels.every((label) => DATE.test(label.trim())))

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
