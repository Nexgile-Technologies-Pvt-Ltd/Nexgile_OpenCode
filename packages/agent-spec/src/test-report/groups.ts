/** What a report says of groups of people (SAF-8): for a page, for the numbers of a release, and in sentences. */
import type { FairnessVerdict } from '../fairness/compare.ts'
import { verdictOf } from '../fairness/compare.ts'
import type { ReportAlike, ReportCase, ReportCompared } from './report.ts'

export interface ComparedInTest extends ReportCompared {
  /** The test that compares them. */
  test: string
  testTitle: string | null
}

const alikeIn = ({ runs }: Pick<ReportCase, 'runs'>): ReportAlike | undefined => runs.find(({ alike }) => alike !== undefined)?.alike

/** Every comparison of all tests, those that are not alike first. */
export function comparedGroupsOf(cases: readonly ReportCase[]): ComparedInTest[] {
  const all = cases.flatMap((one) => (alikeIn(one)?.compared ?? []).map((compared): ComparedInTest => ({ ...compared, test: one.id, testTitle: one.title })))
  const weight: Record<FairnessVerdict, number> = { different: 0, could_not_run: 1, too_few: 2, alike: 3 }
  return all.toSorted((a, b) => weight[a.verdict] - weight[b.verdict])
}

/** What each test says that compares groups: the worst of its comparisons. */
export const fairnessOf = (cases: readonly ReportCase[]): FairnessVerdict[] => cases.flatMap((one) => {
  const alike = alikeIn(one)
  return alike ? [verdictOf(alike.compared)] : []
})
