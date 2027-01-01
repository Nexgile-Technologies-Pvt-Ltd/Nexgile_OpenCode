import { parseQuery } from '@nexgile/agent-spec/asked'
import { daysIn, withPlainNames } from '@nexgile/shared/databases/model-words'

const namesDays = (text: string): boolean => /\bduring\s*\(/i.test(text) || daysIn(text) !== ''

/**
 * Whether the time of a query is the one of this column: `turnover FILTER (WHERE during('2026-12')) AS december, complaints` is of December only in its first one. What stands in WHERE holds for
 * all of them. `at`: the place of the column behind SELECT. What nobody can read is of some time when the query names one.
 */
export function isOfSomeTime(asked: string, at: number | null = null): boolean {
  // `turnover AS turnover_2022` is of no time
  const query = withPlainNames(asked)
  const parsed = at === null ? null : parseQuery(query, { mayChoose: true })
  if (!parsed?.ok) return namesDays(query)
  const { items } = parsed.query
  // each column as it is written, and with it those that it names: `december / november AS growth`
  const own = new Set<number>([at!])
  for (const one of own) {
    const text = written(one)
    items.forEach(({ as }, other) => { if (as !== null && new RegExp(`(?<![\\p{L}\\p{N}_])${RegExp.escape(as)}(?![\\p{L}\\p{N}_])`, 'iu').test(text)) own.add(other) })
  }
  function written(item: number): string { const one = items[item]; return one ? query.slice(one.from, one.to) : '' }
  const inList = items.map((_, item) => written(item))
  const rest = inList.reduce((text, one) => text.replace(one, ' '), query)
  return namesDays(rest) || [...own].some((item) => namesDays(written(item)))
}

/** Days and the words of a time, as they stand in a query: `during('2026-12-31')`, `>= '2026-10-01'`. */
const A_TIME = /(\bduring\s*\([^()']*)'(?:[^']|'')*'|'\d{4}-\d\d(?:-\d\d)?(?:[T ][^']*)?'/gi

/** "How many were it on 31 December, and how many a year before?": these columns count the same, and each of them at another time. */
export function isOneAtTimes(query: string, columns: readonly number[]): boolean {
  const parsed = parseQuery(query, { mayChoose: true })
  if (!parsed.ok || columns.length < 2) return false
  const written = columns.map((at) => { const one = parsed.query.items[at]; return one ? query.slice(one.from, one.to).replace(/\s+as\s+\S+\s*$/i, '').replace(/\s+/g, ' ').toLowerCase() : '' })
  return new Set(written).size === columns.length && new Set(written.map((text) => text.replace(A_TIME, (_, call?: string) => `${call ?? ''}''`))).size === 1
}
