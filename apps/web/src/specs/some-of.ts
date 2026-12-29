/** A list in a sentence that names only its first entries, and says how many there are beside them. */
import { formatList, formatNumber } from '../format'

type T = (key: string, values?: Record<string, unknown>) => string

/** How many a sentence names. */
export const NAMED_IN_SENTENCE = 5

/** "NEX-1, NEX-2, NEX-3, NEX-4, NEX-5 and 7 more"; all of them while they are few. */
export function someOf(names: readonly string[], t: T, most = NAMED_IN_SENTENCE): string {
  const more = names.length - most
  return formatList(more > 0 ? [...names.slice(0, most), t('common.countMore', { count: more, formatted: formatNumber(more) })] : names)
}

/** " and 7 more" behind a list of links that shows its first `shown`; nothing while it shows all. */
export const andMore = (all: number, shown: number, t: T): string => (all > shown ? ` ${t('common.andMore', { count: all - shown, formatted: formatNumber(all - shown) })}` : '')
