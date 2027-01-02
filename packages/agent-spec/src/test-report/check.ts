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
import { mainPart, readReport, type ReportPart, type ReportValues, type TestReportFile } from './report.ts'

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

/** A model where a release runs: its exact name, and its values where the area has such. */
export type ModelHere = string | { name: string; values?: ReportValues }
export const nameOf = (model: ModelHere | undefined): string | undefined => (typeof model === 'object' ? model.name : model)
export const valuesOf = (model: ModelHere | undefined): ReportValues | undefined => (typeof model === 'object' ? model.values : undefined)

export interface ReportQuestion {
  report: Uint8Array
  /** The package of the release, and the digest of its files. */
  package: AgentPackage
  digest: string
  /** The model that does the work of each role, where the release is to run. */
  models?: Record<string, ModelHere>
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
    if ((await testSetDigest(casesOf(pkg, locked), pkg)) !== set.digest) add('another_test_set', 'The test set was changed after the tests. Run them again.')
  } else {
    // without the locked cases nobody can work out the digest. The open ones have to be those of the package, and the package has its own digest
    const open = mainPart(report).cases.filter((one) => !one.locked)
    const isSame = open.length === Object.keys(pkg.tests).length && open.every(({ id, must }) => Object.hasOwn(pkg.tests, id) && must === (pkg.tests[id]!.must ?? true))
    if (!isSame || (set.locked === 0 && (await testSetDigest(casesOf(pkg), pkg)) !== set.digest)) add('another_test_set', 'The cases of the report are not the tests of this package. Run them again.')
  }

  const tools = await toolDigests(pkg)
  const other = [...new Set([...Object.keys(tools), ...Object.keys(report.tools)])].filter((ref) => tools[ref] !== report.tools[ref])
  if (other.length > 0) add('another_tool', `The tests ran with another version of ${other.join(', ')}. Run them again.`)

  if (models) {
    for (const { role, here, there, values } of otherModels(mainPart(report).models, pkg, models)) {
      if (here !== there) add('another_model', `The model of "${role}" is ${here} here. ${there === null ? 'The tests ran without this role' : `The tests ran with ${there}`}. Run them with ${here}.`)
      else for (const words of values) add('another_model', `The model of "${role}" has ${words}. Run them again.`)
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

export interface OtherModel {
  role: string
  /** The exact name of the model that it has here. */
  here: string
  /** The one of the tests. Null: they ran without this role. */
  there: string | null
  /** It is the same model: what is different between its values, as `otherValues` says it. */
  values: string[]
}
/** The name that is asked for, whoever passes the question on, and however it writes the day: `openai/gpt-x@20260101` and `gpt-x-20260101`. */
const bareName = (name: string): string => name.toLowerCase().split('/').at(-1)!.replace('@', '-')
/** A maker that answers with the name that it was asked for says nothing about which model stands behind it. */
export const isOwnName = (name: string, version: string): boolean => bareName(name) === bareName(version)
/** What the tests say about a model here: they ran with this name, or the maker said of each answer that it came from this very model, whatever name was asked for. */
export const ranWith = (tested: ReportPart['models'][string] | undefined, here: string | undefined): boolean => tested !== undefined && here !== undefined && (tested.name === here || tested.version === here)
/** Which model answered in the tests behind a name of a role. */
export interface TestedVersion {
  role: string
  name: string
  version: string
}
/** Only where the maker said more than the name that it was asked for. */
export const versionsIn = (tested: ReportPart['models']): TestedVersion[] =>
  Object.entries(tested).flatMap(([role, { name, version }]) => (!version || isOwnName(name, version) ? [] : [{ role, name, version }]))
/** The same of the whole report, also of the models that step in and of those for easy and hard requests. */
export const testedVersions = ({ parts, levels = [] }: Pick<TestReportFile, 'parts' | 'levels'>): TestedVersion[] => [
  ...parts.flatMap(({ reserve_for, models }) => versionsIn(models).filter(({ role }) => reserve_for === null || role === reserve_for)),
  ...levels.flatMap(({ role, models }) => Object.values(models).flatMap((one) => (one ? versionsIn({ [role]: one }) : []))),
]

/** The roles whose agents work with another model here, or with other values, than in the tests. A role without a model here is none: it cannot work at all. */
export function otherModels(tested: ReportPart['models'], pkg: Pick<AgentPackage, 'agents' | 'workflows' | 'judges'>, models: Readonly<Record<string, ModelHere>>): OtherModel[] {
  return rolesAtWork(pkg).flatMap((role): OtherModel[] => {
    const [here, there] = [nameOf(models[role]), tested[role]?.name ?? null]
    if (here === undefined) return []
    if (!ranWith(tested[role], here)) return [{ role, here, there, values: [] }]
    const values = otherValues(pkg, role, valuesOf(models[role]), tested[role]!.values)
    return values.length > 0 ? [{ role, here, there: here, values }] : []
  })
}

/**
 * What is different between the values of a role here and those of its tests, for people. `here` undefined: the area has no such values, and nothing
 * is compared. A report from before they were written down says nothing about thinking, and that the vendor's own temperature and top-p were taken.
 */
export function otherValues(pkg: Pick<AgentPackage, 'agents'>, role: string, here: ReportValues | undefined, there: ReportValues | undefined): string[] {
  if (!here) return []
  const say = (value: number | undefined) => (value === undefined ? 'the one of its vendor' : String(value))
  const found = there && here.thinking !== there.thinking ? [`its thinking at "${here.thinking}" here, and the tests ran with "${there.thinking}"`] : []
  for (const [name, title] of [['temperature', 'temperature'], ['top_p', 'top-p']] as const) {
    if (here[name] !== there?.[name]) {
      found.push(`another ${title} here (${say(here[name])}) than in the tests (${say(there?.[name])})`)
      continue
    }
    const within = (value: number, values: ReportValues | undefined): number => {
      const range = values?.agents_may_set?.[name]
      return range ? Math.min(Math.max(value, range.from), range.to) : value
    }
    for (const agent of Object.values(pkg.agents)) {
      const asked = agent.model === role ? agent[name] : undefined
      if (asked === undefined) continue
      const [now, then] = [within(Number(asked), here), within(Number(asked), there)]
      if (now !== then) found.push(`another ${title} for the agent "${agent.id}" here (${now}) than in the tests (${then}), because the area lets agents set another range`)
    }
  }
  return found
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
  // an exception holds for the models of the release, and not for a cheaper one in the place of theirs
  const levels = report.levels?.map((part) => ({ ...part, decision: decide({ cases: part.cases, before: null }, report.rules, [], report.seeds.comparison) }))
  return { ...report, parts, ...(levels && { levels }), result: mainPart({ parts }).decision.result }
}

/** The words of a sentence may change with the program. What follows from it may not. */
const sameDecisions = (a: TestReportFile, b: TestReportFile): boolean =>
  a.result === b.result && JSON.stringify(decisionsOf(a)) === JSON.stringify(decisionsOf(b))
const decisionsOf = ({ parts, levels = [] }: TestReportFile) => [parts, levels].map((some) => some.map(({ decision }) => essence(decision)))
const essence = ({ result, rules }: ReportPart['decision']) => [result, ...rules.map(({ rule, outcome, cases }) => [rule, outcome, [...cases].sort()])]

/**
 * Whether this release has passed its tests with this model in place of the model of `role`. `pkg`: to look at the values that its agents ask
 * for. `orFirst`: it may be the model that has the role in the report too, because the same one can stand at another place.
 */
export const passedWithReserve = (report: TestReportFile, role: string, model: ModelHere, pkg: Pick<AgentPackage, 'agents'> = { agents: {} }, orFirst = false): boolean =>
  withDecisions(report).parts.some(({ reserve_for, models, decision }) => (reserve_for === role || (orFirst && reserve_for === null)) && ranWith(models[role], nameOf(model)) && otherValues(pkg, role, valuesOf(model), models[role]!.values).length === 0 && decision.result === 'passed')
