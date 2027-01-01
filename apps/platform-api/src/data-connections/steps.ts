/**
 * ACR-5 (#2460): numbers about a table of which somebody sees only some rows. The exact one says how many rows others have: a question that reads 48,213 bytes more than yesterday tells that
 * something came in. In steps it is enough to know what a question costs, and too little for that.
 */
import type { DataRowRules } from '@nexgile/platform-client'
import type { QuestionRow } from './store.ts'

/** 1, 2, 5, 10, 20 and so on, never less than it is. */
export function inSteps(value: number): number {
  if (!(value > 0)) return 0
  const ten = 10 ** Math.floor(Math.log10(value))
  const step = [1, 2, 5, 10].find((times) => times * ten >= value * (1 - 1e-12)) ?? 10
  return ten >= 1 ? Math.round(step * ten) : Number((step * ten).toPrecision(3))
}
const orNull = (value: number | null): number | null => (value === null ? null : inSteps(value))

/** What somebody has read today, as a part of their day: in hundredths of it. */
export function ofTheDay(bytes: number, { rowRules, limits, manages }: { rowRules: DataRowRules; limits: { personDayBytes: number }; manages: boolean }): number {
  if (manages || rowRules.by === 'everyone' || bytes <= 0) return bytes
  const part = Math.max(1, limits.personDayBytes / 100)
  return Math.round(Math.ceil(bytes / part) * part)
}

/** The numbers of a question, as they are for whoever asked it. */
export const callsOf = ({ ownRows, calls }: Pick<QuestionRow, 'ownRows' | 'calls'>, manages: boolean): number | null => (manages || !ownRows ? calls : orNull(calls))
export const costOf = ({ ownRows, statedBytes, readBytes, usd }: Pick<QuestionRow, 'ownRows' | 'statedBytes' | 'readBytes' | 'usd'>, manages: boolean): Pick<QuestionRow, 'statedBytes' | 'readBytes' | 'usd'> =>
  manages || !ownRows ? { statedBytes, readBytes, usd } : { statedBytes: orNull(statedBytes), readBytes: orNull(readBytes), usd: orNull(usd) }
