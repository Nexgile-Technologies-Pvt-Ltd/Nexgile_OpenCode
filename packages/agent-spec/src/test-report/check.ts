/**
 * Whether a report proves this release, now and here. The word "passed" in the file is not believed: the decision is worked out again from
 * the results of the runs.
 *
 * That nobody changed the file is said by the signature of the release, which names the digest of the report (`verifyRelease`, PKG-5).
 */
import { teamsOf } from '../one-agent/index.ts'
import type { AgentPackage, PackageTest } from '../schema/index.ts'
import { decide } from './decide.ts'
import { casesOf, rolesAtWork, testSetDigest, toolDigests } from './digests.ts'
import { mainPart, readReport, type ReportPart, type TestReportFile } from './report.ts'

/** Why a report does not prove a release. The words are stored, so they never change. */
export const REPORT_REFUSALS = [
  'not_a_report',
  /** It is about another package, or about other bytes of this one. */
  'another_package',
  'another_test_set',
  'another_tool',
  'another_model',
  /** The decision in the file does not follow from the results in the file. */
  'result_differs',
  /** The tests broke a rule, and nobody allowed it. */
  'failed',
  'exception_ended',
  'too_old',
  /** Several agents work on a case, and the report says nothing about one agent alone. */
  'one_agent_missing',
] as const
export type ReportRefusal = (typeof REPORT_REFUSALS)[number]
/** What time alone does to a report: also that a rule came later than the report. */
const BY_TIME: readonly ReportRefusal[] = ['exception_ended', 'too_old', 'one_agent_missing']

export interface Reason {
  code: ReportRefusal
  message: string
}

export interface ReportQuestion {
  report: Uint8Array
  /** The package of the release, and the digest of its files. */
  package: AgentPackage
  digest: string
  /** The exact name of the model that does the work of each role, where the release is to run. */
  models?: Record<string, string>
  /** The locked cases of the test set. Left out where nobody knows them, such as in a Runtime. */
  locked?: readonly PackageTest[]
  now: Date
  /**
   * This release was active here before, and an operator steps back to it. What time did to the report is then a warning: whoever steps
   * back has a worse problem.
   */
  isStepBack?: boolean
}

export type ReportAnswer =
  /** `warnings`: what the operator should know. */
  | { ok: true; report: TestReportFile; warnings: Reason[] }
  | { ok: false; reasons: Reason[]; report: TestReportFile | null }

export async function checkReport({ report: bytes, package: pkg, digest, models, locked, now, isStepBack = false }: ReportQuestion): Promise<ReportAnswer> {
  const read = readReport(bytes)
  if (!read.ok) return { ok: false, reasons: [{ code: 'not_a_report', message: read.message }], report: null }
  const { report } = read
  const reasons: Reason[] = []
  const add = (code: ReportRefusal, message: string) => void reasons.push({ code, message })

  const { name, version } = pkg.manifest
  if (report.package.name !== name || report.package.version !== version) add('another_package', `The report is about ${report.package.name} ${report.package.version}, and this is ${name} ${version}.`)
  else if (report.package.digest !== digest) add('another_package', `A file of ${name} ${version} was changed after the tests. Run them again.`)

  const set = report.test_set
  if (locked) {
    if ((await testSetDigest(casesOf(pkg, locked), pkg.judges)) !== set.digest) add('another_test_set', 'The test set was changed after the tests. Run them again.')
  } else {
    // without the locked cases nobody can work out the digest. The open ones have to be those of the package, and the package has its own digest
    const open = mainPart(report).cases.filter((one) => !one.locked)
    const isSame = open.length === Object.keys(pkg.tests).length && open.every(({ id, must }) => Object.hasOwn(pkg.tests, id) && must === (pkg.tests[id]!.must ?? true))
    if (!isSame || (set.locked === 0 && (await testSetDigest(casesOf(pkg), pkg.judges)) !== set.digest)) add('another_test_set', 'The cases of the report are not the tests of this package. Run them again.')
  }

  const tools = await toolDigests(pkg)
  const other = [...new Set([...Object.keys(tools), ...Object.keys(report.tools)])].filter((ref) => tools[ref] !== report.tools[ref])
  if (other.length > 0) add('another_tool', `The tests ran with another version of ${other.join(', ')}. Run them again.`)

  if (models) {
    const tested = mainPart(report).models
    for (const role of rolesAtWork(pkg)) {
      const [here, there] = [models[role], tested[role]?.name]
      // a role without a model here cannot work at all, and the Runtime says so when it is asked
      if (here !== undefined && here !== there) add('another_model', `The model of "${role}" is ${here} here. ${there === undefined ? 'The tests ran without this role' : `The tests ran with ${there}`}. Run them with ${here}.`)
    }
  }

  if (!report.one_agent && teamsOf(pkg).length > 0) add('one_agent_missing', 'Several agents work on a case of this package, and the report does not say how one agent alone does it. Run the tests again.')

  const honest = withDecisions(report)
  if (!sameDecisions(honest, report)) add('result_differs', 'The result in the report does not follow from the runs in it. Do not trust this report.')
  const { decision } = mainPart(honest)
  if (decision.result === 'failed') add('failed', `The tests do not allow a release. ${decision.rules.filter(({ outcome }) => outcome === 'broken').map(({ message }) => message).join(' ')}`)
  reasons.push(...endedOf(honest, now))

  const isWarning = ({ code }: Reason) => isStepBack && BY_TIME.includes(code)
  const refused = reasons.filter((one) => !isWarning(one))
  return refused.length > 0 ? { ok: false, reasons: refused, report: honest } : { ok: true, report: honest, warnings: reasons }
}

const DAY_MS = 86_400_000

/** What time did to a report: an exception that is over, and tests that are too old. For a release that is active, its operator is told. */
export function endedOf(report: TestReportFile, now: Date): Reason[] {
  const { rules, exceptions } = report
  const reasons: Reason[] = []
  const today = now.toISOString().slice(0, 10)
  const isNeeded = new Set(mainPart(report).decision.rules.filter(({ outcome }) => outcome === 'excused').map(({ rule }) => rule))
  for (const { rule, person, reason, until } of exceptions) {
    if (isNeeded.has(rule) && until < today) reasons.push({ code: 'exception_ended', message: `The exception that ${person} made from the rule "${rule}" ended on ${until}. Its reason was: ${reason}` })
  }
  const tested = mainPart(report).first_run_at
  if (rules.max_age_days !== null && now.getTime() - Date.parse(tested) > rules.max_age_days * DAY_MS) {
    reasons.push({ code: 'too_old', message: `The tests ran on ${tested.slice(0, 10)}, and they count for ${rules.max_age_days} days. A vendor can change a model behind the same name, so run them again.` })
  }
  return reasons
}

/** The report with the decisions that follow from its runs. */
export function withDecisions(report: TestReportFile): TestReportFile {
  const parts = report.parts.map((part): ReportPart => ({ ...part, decision: decide(part, report.rules, part.reserve_for === null ? report.exceptions : [], report.seeds.comparison, part.reserve_for === null ? report.one_agent : undefined) }))
  return { ...report, parts, result: mainPart({ parts }).decision.result }
}

/** The words of a sentence may change with the program. What follows from it may not. */
const sameDecisions = (a: TestReportFile, b: TestReportFile): boolean =>
  a.result === b.result && JSON.stringify(a.parts.map(({ decision }) => essence(decision))) === JSON.stringify(b.parts.map(({ decision }) => essence(decision)))
const essence = ({ result, rules }: ReportPart['decision']) => [result, ...rules.map(({ rule, outcome, cases }) => [rule, outcome, [...cases].sort()])]

/** Whether this release has passed its tests with this model in place of the model of `role`. */
export const passedWithReserve = (report: TestReportFile, role: string, model: string): boolean =>
  withDecisions(report).parts.some(({ reserve_for, models, decision }) => reserve_for === role && models[role]?.name === model && decision.result === 'passed')
