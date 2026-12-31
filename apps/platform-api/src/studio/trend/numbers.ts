/** What Studio keeps of a test report for the trend over all versions (QUA-6). Pure, and called in the process that reads the report. */
import { mainPart, numbersOf, outcomesOf, type TestName, type TestOutcomes, type TestReportFile } from '@nexgile/agent-spec/test-report'
import type { StudioTrendNumbers } from '@nexgile/platform-client'
import { STUDIO_TREND_LIMITS as L } from '@nexgile/platform-client/schemas/studio-test-trend'

export interface KeptNumbers {
  /** The digest of the tests that ran. */
  testSet: string
  result: TestReportFile['result']
  testedAt: string
  numbers: StudioTrendNumbers
  /** Null: there are too many tests to keep that. */
  outcomes: TestOutcomes | null
}

/** All of them, as `changesOf` finds them. */
export interface KeptChanges {
  since: number
  testsChanged: boolean
  /** Null: one of the two reports has no outcomes. */
  tests: { fell: TestName[]; rose: TestName[]; added: number; removed: number } | null
}

const WORST = ['different', 'could_not_run', 'too_few', 'alike']
const hundredths = (value: number): number => Math.round(value * 100) / 100

export function keptOf(report: TestReportFile): KeptNumbers {
  const { judges, costUsd, ms, fairness, ...counts } = numbersOf(report)
  return {
    testSet: report.test_set.digest,
    result: report.result,
    testedAt: mainPart(report).first_run_at,
    numbers: {
      ...counts,
      // a millionth of a dollar, as the prices of the models have it
      costUsd: costUsd === null ? null : Number(costUsd.toFixed(6)),
      ms: ms === null ? null : Math.round(ms),
      judges: judges.slice(0, L.judges).map(({ judge, title, least, most, judged, good, average }) => ({ file: judge, title, least, most, judged, good, average: average === null ? null : hundredths(average) })),
      // the worst first, so that the ones that are kept say enough
      ...(fairness.length > 0 && { fairness: fairness.toSorted((a, b) => WORST.indexOf(a) - WORST.indexOf(b)).slice(0, L.fairness) }),
    },
    outcomes: counts.tests > L.tests ? null : outcomesOf(report),
  }
}
