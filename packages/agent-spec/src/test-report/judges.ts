/** What each judge said in all runs together (QUA-1): how often it found an answer good, how many points it gave, and what it cost. */
import type { ReportCase } from './report.ts'

export interface JudgeSum {
  /** The file of the judge, or null for a check that stands in a test. */
  judge: string | null
  title: string
  version: number | null
  least: number
  most: number
  /** Answers with a result, and how many of them were good. */
  judged: number
  good: number
  /** Answers that it could not judge. */
  none: number
  /** The average on its scale, or null when it judged nothing. */
  average: number | null
  /** In US dollars, or null when nobody knows a price. */
  cost: number | null
  /** Whether a model was asked. */
  asksModel: boolean
}

/** Sorted by what went wrong most often. A check of a test has no file, so those with the same title are one. */
export function judgesOf(cases: ReadonlyArray<Pick<ReportCase, 'runs'>>): JudgeSum[] {
  const all = cases.flatMap(({ runs }) => runs.flatMap(({ judges = [] }) => judges))
  const sums = [...Map.groupBy(all, ({ judge, title, version, most }) => JSON.stringify([judge, judge === null ? title : '', version ?? null, most])).values()].map((some): JudgeSum => {
    const { judge, title, version = null, least, most } = some[0]!
    const results = some.flatMap(({ result, good_from }) => (result === null ? [] : [{ result, isGood: result >= good_from }]))
    const costs = some.map(({ cost_usd }) => cost_usd)
    return {
      judge, title, version, least, most,
      judged: results.length,
      good: results.filter(({ isGood }) => isGood).length,
      none: some.length - results.length,
      average: results.length === 0 ? null : results.reduce((sum, { result }) => sum + result, 0) / results.length,
      cost: costs.includes(null) ? null : costs.reduce((sum, cost) => sum + Number(cost), 0),
      asksModel: some.some(({ asked }) => asked > 0),
    }
  })
  const wrong = ({ judged, good, none }: JudgeSum): number => judged - good + none
  return sums.sort((a, b) => wrong(b) - wrong(a) || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0))
}
