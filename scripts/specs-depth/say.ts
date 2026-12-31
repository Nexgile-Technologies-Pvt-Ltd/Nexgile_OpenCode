/** The numbers in the words of a page or a terminal. The page of numbers reads this in the browser. */
import type { DepthNumber, Evidence } from './count.ts'
import type { Change } from './nights/change.ts'

/** A value as a person reads it: `9.4`, `96 %`, `$7.80`, `52 min`. */
export function sayValue({ unit, value }: Pick<DepthNumber, 'unit' | 'value'>): string {
  if (value === null) return '-'
  if (unit === 'share') return `${(value * 100).toFixed(1).replace(/\.0$/, '')} %`
  if (unit === 'usd') return `$${value.toFixed(2)}`
  if (unit === 'minutes') return `${value.toFixed(0)} min`
  return unit === 'average' ? value.toFixed(1) : String(value)
}

/** What a change is without the products that grew or shrank, where that says something else than its two values. */
export const sayEven = ({ even }: Change, unit: DepthNumber['unit']): string =>
  even ? `${sayValue({ unit, value: even.from })} -> ${sayValue({ unit, value: even.to })} with each product as large as in the other run` : ''

/** Nobody looked: such a judgement is neither for a number nor against it. */
export const isJudged = (e: Pick<Evidence, 'why'>): boolean => !e.why?.startsWith('not judged')

/** Where a planted mistake should have been noticed: the feature of the answer sheet, and the pages of this run that are nearest to it. */
export const sayExpected = ({ on, pages }: NonNullable<Evidence['planted']>): string =>
  `The answer sheet expects it on "${on}"${pages && pages.length > 0 ? `. Nearest to it in this run: ${pages.map((p) => `"${p}"`).join(', ')}` : ''}`
