/**
 * The open cases of test sets in the test reports of a project: real runs that somebody took in as rows (EVA-6), and the cases of a set of which all run
 * (#2412, docs/agents/test-sets.md). They are open to everybody here, and no files of the package. So a report has only the number of each and the kinds of
 * what went wrong, as of a locked case, and the project knows which case that is. Pure.
 */
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { casesOf, mainPart, numbersOutside, type ReportRun, testSetDigest, type TestReportFile } from '@nexgile/agent-spec/test-report'

/** An open case of a test set that runs with a release: no file of the package has it. */
export interface RowOfRelease {
  /** The id of its test. */
  test: string
  setId: string
  caseId: string
  title: string
}
/** What runs beside the files of the package. */
export interface CasesOfRelease {
  /** The tests of them all, as an order for a Runtime and a report call them: the locked cases, and the rows. */
  locked: unknown[]
  /** Who the rows among them are. */
  rows: readonly RowOfRelease[]
}

/** The rows by their numbers in this report. None when its tests are not those of now: a number would be another case then. */
export async function rowsIn(report: TestReportFile, pkg: Pick<AgentPackage, 'tests' | 'judges'> & Partial<AgentPackage>, { locked, rows }: CasesOfRelease): Promise<ReadonlyMap<string, RowOfRelease>> {
  const outside = locked as PackageTest[]
  if (rows.length === 0 || report.test_set.locked !== outside.length || (await testSetDigest(casesOf(pkg, outside), pkg)) !== report.test_set.digest) return new Map()
  const numbers = numbersOutside(outside.map(({ id }) => id))
  return new Map(rows.map((row) => [numbers.get(row.test)!, row]))
}

const SAYS: Record<string, string> = {
  state: 'It ended in another way than the case expects.',
  action: 'Something else was done than the case expects.',
  other_change: 'Something was changed that the case does not expect.',
  judge: 'A judge did not find it right.',
}
/** What came out of each row in this report, all of its runs with the models of the package. */
export function cameOf(report: TestReportFile, rows: ReadonlyMap<string, RowOfRelease>): Array<Pick<RowOfRelease, 'setId' | 'caseId'> & { runs: number; passed: number; why: string | null }> {
  return mainPart(report).cases.flatMap(({ id, runs }) => {
    const row = rows.get(id)
    if (!row || runs.length === 0) return []
    return [{ setId: row.setId, caseId: row.caseId, runs: runs.length, passed: runs.filter(({ result }) => result === 'passed').length, why: runs.map(sayOfRow).find((says) => says !== null) ?? null }]
  })
}

/** What went wrong in a run of a row, as far as its report knows it. */
export const sayOfRow = ({ failures, problem }: Pick<ReportRun, 'failures' | 'problem'>): string | null =>
  failures?.[0] ? (SAYS[failures[0].check] ?? 'Something came out that the case does not expect.') : problem ? 'It could not run to its end.' : null
