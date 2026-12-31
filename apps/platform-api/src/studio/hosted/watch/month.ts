/**
 * The file of a month that the page of the state gives away (RDY-8): everything that `scripts/hosted-uptime.py` needs to work out the uptime once more, and nothing of what was counted. Without a name or an
 * address, so that it can be sent on.
 */
import type { LooksOfHour, Span } from './rule.ts'

export interface MonthOf {
  /** When it began to work, and when it was over. Null: it goes on. */
  from: number
  until: number | null
  spans: ReadonlyArray<Span>
  rows: ReadonlyArray<LooksOfHour & { ms: readonly number[] }>
}

export const MONTH_HEAD = 'kind,from,until,place,results,milliseconds'
const iso = (at: number | null): string => (at === null ? '' : new Date(at).toISOString())

export function monthFile({ from, until, spans, rows }: MonthOf): string {
  const lines = [MONTH_HEAD, `existed,${iso(from)},${iso(until)},,,`]
  for (const one of spans) lines.push(`${one.kind},${iso(one.from)},${iso(one.until)},,,`)
  for (const { hour, place, results, ms } of [...rows].sort((a, b) => a.hour - b.hour || (a.place < b.place ? -1 : 1))) lines.push(`measured,${iso(hour)},,${place},${results},${ms.join(' ')}`)
  return `${lines.join('\n')}\n`
}
