/**
 * What the test report of a release says in this area (EVL-3). A release whose tests did not pass is not activated, a reserve answers only
 * when the tests passed with it, and the operators are told what time or the settings did to the report of the active one.
 */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { checkReport, passedWithReserve, type Reason, type TestReportFile } from '@nexgile/agent-spec/test-report'

/** Why the tests of a release are no proof here: a reason of `checkReport`, or that there are none. */
export interface TestsReason {
  code: Reason['code'] | 'no_report'
  message: string
}

export interface TestsOfRelease {
  /** Null: there is no report, or it cannot be read. */
  report: TestReportFile | null
  /** Empty: they prove it. */
  reasons: TestsReason[]
  /** What time did to the tests, when somebody steps back to a release that worked here: they have a worse problem, so it holds nobody up. */
  warnings: TestsReason[]
}

/** The exact name of the model that does the work of each role in an area. */
export type AreaModels = Readonly<Record<string, string>>

interface TestsQuestion {
  report: Uint8Array | undefined
  package: AgentPackage
  digest: string
  models: AreaModels
  now: Date
  isStepBack: boolean
}

export async function testsOf({ report, ...question }: TestsQuestion): Promise<TestsOfRelease> {
  if (!report) return { report: null, reasons: [{ code: 'no_report', message: 'This release has no test report.' }], warnings: [] }
  const answer = await checkReport({ report, ...question })
  return { report: answer.report, reasons: answer.ok ? [] : answer.reasons, warnings: answer.ok ? answer.warnings : [] }
}

/**
 * Whether the tests of this release passed with `model` in place of its main model. What time did to the report does not count here: the
 * main model is away right now, and its operators know already that the tests are old.
 */
export async function passedWith(question: Omit<TestsQuestion, 'models' | 'isStepBack'>, model: string): Promise<boolean> {
  const { report, reasons } = await testsOf({ ...question, models: {}, isStepBack: true })
  return report !== null && reasons.length === 0 && passedWithReserve(report, 'main', model)
}
