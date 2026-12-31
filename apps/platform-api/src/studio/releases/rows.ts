/**
 * The real runs of a project in its test reports (EVA-6, docs/agents/test-sets.md). A run that somebody took in as a row of a test set is open to everybody
 * here, and it is no file of the package. So a report has only its number and the kinds of what went wrong, as of a locked case, and the project knows who
 * that is. Pure.
 */
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { casesOf, numbersOutside, type ReportRun, testSetDigest, type TestReportFile } from '@nexgile/agent-spec/test-report'

/** A real run that is a row of a test set: an open case of the project that is no file of its package. */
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
export async function rowsIn(report: TestReportFile, pkg: Pick<AgentPackage, 'tests' | 'judges'>, { locked, rows }: CasesOfRelease): Promise<ReadonlyMap<string, RowOfRelease>> {
  const outside = locked as PackageTest[]
  if (rows.length === 0 || report.test_set.locked !== outside.length || (await testSetDigest(casesOf(pkg, outside), pkg.judges)) !== report.test_set.digest) return new Map()
  const numbers = numbersOutside(outside.map(({ id }) => id))
  return new Map(rows.map((row) => [numbers.get(row.test)!, row]))
}

const SAYS: Record<string, string> = {
  state: 'It ended in another way than the case expects.',
  action: 'Something else was done than the case expects.',
  other_change: 'Something was changed that the case does not expect.',
  judge: 'A judge did not find it right.',
}
/** What went wrong in a run of a row, as far as its report knows it. */
export const sayOfRow = ({ failures, problem }: Pick<ReportRun, 'failures' | 'problem'>): string | null =>
  failures?.[0] ? (SAYS[failures[0].check] ?? 'Something came out that the case does not expect.') : problem ? 'It could not run to its end.' : null
