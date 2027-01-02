/**
 * "How many active customers did we have on 31 December 2026, and how many a year before?" came back as 775 and 775 (#2556): one number of the company, twice, under the names "how many 2026" and "how
 * many 2025". Nobody sees that on a card, and a chart draws two equal columns.
 */
import type { CheckedQuestion } from './check.ts'
import type { AskedExpr, AskedQuery } from './parse.ts'

export const SAME_NUMBER = 'are one and the same number here, so the second one says nothing of its own.'

/** What it asks for, and not where that stands in the text. */
const meaning = (expr: AskedExpr): string => JSON.stringify(expr, (key, value: unknown) => ((key === 'from' || key === 'to') && typeof value === 'number' ? undefined : value))
/** What the answer says of it. */
export function sameTwice({ items }: Pick<AskedQuery, 'items'>, { columns }: Pick<CheckedQuestion, 'columns'>): string[] {
  const seen = new Map<string, string>()
  return items.flatMap(({ expr }, at) => {
    const column = columns[at]
    // a name or a region that stands there twice is no number
    if (column === undefined || items.length !== columns.length || !('formula' in column.from)) return []
    const [own, title] = [meaning(expr), column.title.replaceAll('_', ' ')]
    const before = seen.get(own)
    if (before === undefined) seen.set(own, title)
    return before === undefined || before === title ? [] : [`"${before}" and "${title}" ${SAME_NUMBER}`]
  }).slice(0, 1)
}
