/**
 * What the test report of a release says in this area (EVL-3). A release whose tests did not pass is not activated, a reserve answers only
 * when the tests passed with it, and the operators are told what time or the settings did to the report of the active one.
 */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { checkLevels, checkReport, type LevelsAnswer, type LevelsHere, mainPart, type ModelHere, type OtherModel, otherModels, passedWithReserve, type Reason, rolesAtWork, type TestedVersion, testedVersions, type TestReportFile } from '@nexgile/agent-spec/test-report'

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

/** The model that does the work of each role in an area: its exact name, and its values where the area has the part `models`. */
export type AreaModels = Readonly<Record<string, ModelHere>>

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
 * Whether the tests of this release passed with `model` in place of the one that has this role. What time did to the report does not count
 * here: the first model is away right now, and its operators know already that the tests are old.
 */
export async function passedWith(question: Omit<TestsQuestion, 'models' | 'isStepBack'>, role: string, model: ModelHere, isInList: boolean): Promise<boolean> {
  const { report, reasons } = await testsOf({ ...question, models: {}, isStepBack: true })
  return report !== null && reasons.length === 0 && passedWithReserve(report, role, model, question.package, isInList)
}

/** Whether the tests of this release say that easy requests of this role may go to another model, and why not (MDL-3). As above, time does not count. */
export async function levelsOf(question: Omit<TestsQuestion, 'models' | 'isStepBack'>, role: string, here: LevelsHere): Promise<LevelsAnswer> {
  const { report, reasons } = await testsOf({ ...question, models: {}, isStepBack: true })
  if (report && reasons.length === 0) return checkLevels(report, role, here, question.package)
  return { ok: false, why: 'not_tested', message: reasons[0]!.message, compared: null }
}

/** What the page of the models says about the tests of a release: when they ran, and what speaks against them now. */
export interface TestsForModels {
  /** When they ran. Null: there is no report, or nobody can read it. */
  at: Date | null
  /** The roles that have another model now, or other values. */
  others: OtherModel[]
  /** Everything else that is in the way, such as that they are too old. */
  reasons: TestsReason[]
  /** Which models answered in them, where the maker said more than the name that it was asked for. */
  versions: readonly TestedVersion[]
}

export async function testsForModels(question: Omit<TestsQuestion, 'isStepBack'>): Promise<TestsForModels> {
  const { report, reasons } = await testsOf({ ...question, isStepBack: false })
  return { at: report && new Date(report.made_at), others: report ? otherModels(mainPart(report).models, question.package, question.models) : [], reasons: reasons.filter(({ code }) => code !== 'another_model'), versions: report ? testedVersions(report) : [] }
}

/** Whether tests of this release can say anything about a model of this role: no agent works with that of a judge. */
export const isTestedRole = (pkg: AgentPackage, role: string): boolean => rolesAtWork(pkg).includes(role)
