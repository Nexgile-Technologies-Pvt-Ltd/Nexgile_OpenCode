/** Makes a report from what the runs gave (EVL-1), and adds an exception to one. */
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { COMPARE_DEFAULTS } from '@nexgile/agent-spec/compare'
import { decide } from './decide.ts'
import { casesOf, testSetDigest, toolDigests } from './digests.ts'
import { type GateException, type GateRules, LONGEST_MESSAGE, mainPart, REPORT_FORMAT, type ReportPart, type ReportRun, ReportSchema, START_RULES, type TestReportFile, WITHOUT_EXCEPTION } from './report.ts'

/** One run of one case, as `runTests` gives it. */
export interface TestedRun {
  test: string
  result: 'passed' | 'failed' | 'could_not_run'
  failures: ReadonlyArray<{ check: string; forbidden: boolean; step: string | null; message: string }>
  problem: { code: string; message: string } | null
  /** Null when nobody knows the price. */
  costUsd: string | null
  ms: number
}

export interface PartInput {
  /** The role whose model was away in these runs, so that its reserve did the work. */
  reserveFor?: string
  /** The model that did the work of each role: its exact name, and the version that the vendor named. */
  models: Record<string, { name: string; version: string | null }>
  firstRunAt: Date
  lastRunAt: Date
  results: readonly TestedRun[]
  /** The active version on the same cases with the same models, or null when there is none. */
  before: { version: string; digest: string; results: readonly TestedRun[] } | null
}

export interface ReportInput {
  package: AgentPackage
  /** The digest of the files of the package. */
  digest: string
  /** Cases that are not in the package. */
  locked?: readonly PackageTest[]
  parts: readonly PartInput[]
  rules?: GateRules
  madeAt: Date
  /** The person or the program that let the cases run. */
  madeBy: string
  program: { name: string; version: string }
  seed?: number
}

export async function makeReport({ package: pkg, digest, locked = [], parts, rules = START_RULES, madeAt, madeBy, program, seed = COMPARE_DEFAULTS.seed }: ReportInput): Promise<TestReportFile> {
  const set = casesOf(pkg, locked)
  const twice = locked.find(({ id }) => Object.hasOwn(pkg.tests, id))
  if (twice) throw new RangeError(`The case "${twice.id}" is in the package and locked too.`)
  // the numbers of the locked cases follow from their names, so they are the same in both versions and in the next report
  const names = new Map(set.map(({ test, locked: isLocked }) => [test.id, isLocked ? '' : test.id]))
  ;[...names].filter(([, name]) => name === '').map(([id]) => id).sort().forEach((id, index) => names.set(id, `#${index + 1}`))

  const runsOf = (results: readonly TestedRun[]): Map<string, TestedRun[]> => {
    const byTest = Map.groupBy(results, ({ test }) => test)
    for (const id of byTest.keys()) if (!names.has(id)) throw new RangeError(`There is a result of "${id}", and the test set has no such case.`)
    return byTest
  }
  const partOf = ({ reserveFor, models, firstRunAt, lastRunAt, results, before }: PartInput): ReportPart => {
    const mine = runsOf(results)
    const old = before && runsOf(before.results)
    const cases = set.map(({ test, locked: isLocked }) => ({
      id: names.get(test.id)!,
      title: isLocked ? null : test.title,
      must: test.must ?? true,
      locked: isLocked,
      runs: (mine.get(test.id) ?? []).map((run) => runOf(run, isLocked)),
    }))
    const part = {
      cases,
      before: before && { version: before.version, digest: before.digest, cases: set.map(({ test }) => ({ id: names.get(test.id)!, runs: (old!.get(test.id) ?? []).map(({ result, costUsd, ms }) => ({ result, cost_usd: costUsd, ms })) })) },
    }
    return { reserve_for: reserveFor ?? null, models, first_run_at: firstRunAt.toISOString(), last_run_at: lastRunAt.toISOString(), ...part, decision: decide(part, rules, [], seed) }
  }
  const made = parts.map(partOf)
  return ReportSchema.parse({
    format: REPORT_FORMAT,
    package: { name: pkg.manifest.name, version: pkg.manifest.version, digest },
    result: mainPart({ parts: made })?.decision.result,
    made_at: madeAt.toISOString(),
    made_by: madeBy,
    program,
    test_set: { digest: await testSetDigest(set), cases: set.length, must: set.filter(({ test }) => test.must ?? true).length, locked: locked.length },
    tools: await toolDigests(pkg),
    seeds: { comparison: seed },
    rules,
    exceptions: [],
    parts: made,
  } satisfies Record<keyof TestReportFile, unknown>)
}

function runOf({ result, costUsd, ms, failures, problem }: TestedRun, isLocked: boolean): ReportRun {
  const said = (message: string): string | null => (isLocked ? null : short(message))
  return {
    result,
    cost_usd: costUsd,
    ms,
    ...(failures.length > 0 && { failures: failures.slice(0, 100).map(({ check, forbidden, step, message }) => ({ check, ...(forbidden && { forbidden: true as const }), step: isLocked ? null : step, message: said(message) })) }),
    ...(problem && { problem: { code: problem.code, message: said(problem.message) } }),
  }
}

const short = (message: string): string => (message.length <= LONGEST_MESSAGE ? message || '-' : `${message.slice(0, LONGEST_MESSAGE - 1).toWellFormed()}…`)

/**
 * The report with one more exception, and with the decision that follows. It holds for the cases that break the rule in this report, and for
 * no later report. Whoever calls this has checked that `person` has the right to release.
 */
export function withException(report: TestReportFile, { rule, person, reason, until }: Omit<GateException, 'cases'>): TestReportFile {
  const found = mainPart(report).decision.rules.find((one) => one.rule === rule)!
  if (WITHOUT_EXCEPTION.includes(rule)) throw new RangeError(`There is no exception from this rule: ${found.message}`)
  if (found.outcome !== 'broken') throw new RangeError(`No exception is needed: ${found.message}`)
  if (until < report.made_at.slice(0, 10)) throw new RangeError(`An exception until ${until} is over before it begins.`)
  const exceptions = [...report.exceptions, { rule, cases: found.cases, person, reason, until }]
  const parts = report.parts.map((part) => (part.reserve_for === null ? { ...part, decision: decide(part, report.rules, exceptions, report.seeds.comparison) } : part))
  return ReportSchema.parse({ ...report, exceptions, parts, result: mainPart({ parts }).decision.result })
}
