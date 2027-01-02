import type { HowMade } from './check.ts'

/** Functions over many rows, and the ways to write them. */
export const FUNCTIONS: Readonly<Record<string, HowMade>> = {
  sum: 'sum', total: 'sum', avg: 'average', average: 'average', mean: 'average', min: 'min', minimum: 'min', max: 'max', maximum: 'max', count: 'count', count_big: 'count', count_if: 'count', countif: 'count',
  median: 'percentile', percentile: 'percentile',
  count_distinct: 'count_different', count_different: 'count_different', approx_count_distinct: 'count_different', approx_distinct: 'count_different',
}
/** `measure(turnover)`: some systems have a word for a number with one meaning. */
export const MEASURES = new Set(['measure', 'number', 'metric', 'aggregate', 'agg'])
