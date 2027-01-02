/** What an answer says of the tax: which of its amounts have it in them, and which are without it. Somebody who sees two amounts in euros takes them for the same kind. */
import type { TaxOf } from '../meanings/index.ts'
import type { CheckedColumn } from './check.ts'

/** For a column of an answer: only what somebody has said. */
export const saysTax = (tax: TaxOf | null): Pick<CheckedColumn, 'tax'> => (tax?.tax ? { tax: tax.tax } : {})

const quoted = (titles: readonly string[]): string => { const all = [...new Set(titles)].map((title) => `"${title}"`); return all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}` }
/** In the order in which a person would ask: what is without it, and what has it. That something is the tax itself says its name. */
export function aboutTax(columns: ReadonlyArray<Pick<CheckedColumn, 'title' | 'tax'>>): string[] {
  const of = (kind: CheckedColumn['tax']): string[] => columns.filter(({ tax }) => tax === kind).map(({ title }) => title)
  const [without, including] = [of('excluded'), of('included')]
  return [...(without.length > 0 ? [`Without the tax: ${quoted(without)}.`] : []), ...(including.length > 0 ? [`With the tax in it: ${quoted(including)}.`] : [])]
}
