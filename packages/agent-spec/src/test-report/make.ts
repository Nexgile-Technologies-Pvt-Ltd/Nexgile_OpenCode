/** Makes a report from what the runs gave (EVL-1), and adds an exception to one. */
import { type GroupsOfTest, sayCompared } from '../fairness/index.ts'
import { type JudgeResult, worstOf } from '../judges/index.ts'
import { teamsOf } from '../one-agent/index.ts'
import type { AgentPackage, PackageTest } from '../schema/index.ts'
import { COMPARE_DEFAULTS } from '../compare/index.ts'
import { decide } from './decide.ts'
import { casesOf, numbersOutside, testSetDigest, toolDigests } from './digests.ts'
import { judgedBefore } from './judges.ts'
import { COMPARED_KEPT, type GateException, type GateRules, type LevelsPart, LONGEST_MESSAGE, mainPart, type OneAgentPart, REPORT_FORMAT, type ReportAlike, type ReportCase, type ReportInVariant, type ReportJudged, type ReportPart, type ReportRun, ReportSchema, START_RULES, type TestReportFile, WITHOUT_EXCEPTION } from './report.ts'

/** One run of one case, as `runTests` gives it. */
export interface TestedRun {
  test: string
  result: 'passed' | 'failed' | 'could_not_run'
  failures: ReadonlyArray<{ check: string; forbidden: boolean; step: string | null; message: string }>
  problem: { code: string; message: string } | null
  /** What the judges said (QUA-1). Left out when nothing was judged. */
  judges?: readonly JudgeResult[]
  /** How groups of people were treated (SAF-8). Left out when the test compares none, and in all runs but the first. */
  alike?: GroupsOfTest
  /** What came of each variant of a decision table. Left out when the case is about one of them alone. */
  each?: ReadonlyArray<{ variant: string; title: string | null } & Pick<TestedRun, 'result' | 'failures' | 'problem'>>
  /** Null when nobody knows the price. */
  costUsd: string | null
  ms: number
}

export interface PartInput {
  /** The role whose model was away in these runs, so that its reserve did the work. */
  reserveFor?: string
  /** The model that did the work of each role: its exact name, and the version that the vendor named. */
  models: ReportPart['models']
  firstRunAt: Date
  lastRunAt: Date
  results: readonly TestedRun[]
  /** The active version on the same cases with the same models, or null when there is none. */
  before: { version: string; digest: string; results: readonly TestedRun[] } | null
}

/** The same cases once more, with the easy requests of a role at a cheaper model (MDL-3). */
export interface LevelsInput {
  role: string
  models: LevelsPart['models']
  sureFrom: number
  requests: LevelsPart['requests']
  firstRunAt: Date
  lastRunAt: Date
  results: readonly TestedRun[]
}

export interface ReportInput {
  package: AgentPackage
  /** The digest of the files of the package. */
  digest: string
  /** Cases that are not in the package. */
  locked?: readonly PackageTest[]
  parts: readonly PartInput[]
  /** One agent alone with the same models, or why it did not run. Only for a package in which several agents work on a case. */
  oneAgent?: { outcome: OneAgentPart['outcome']; message: string | null; results?: readonly TestedRun[] }
  /** One for each role whose easy requests another model may answer. */
  levels?: readonly LevelsInput[]
  rules?: GateRules
  madeAt: Date
  /** The person or the program that let the cases run. */
  madeBy: string
  program: { name: string; version: string }
  seed?: number
}

export async function makeReport({ package: pkg, digest, locked = [], parts, oneAgent, levels = [], rules = START_RULES, madeAt, madeBy, program, seed = COMPARE_DEFAULTS.seed }: ReportInput): Promise<TestReportFile> {
  const set = casesOf(pkg, locked)
  const twice = locked.find(({ id }) => Object.hasOwn(pkg.tests, id))
  if (twice) throw new RangeError(`The case "${twice.id}" is in the package and locked too.`)
  const names = new Map([...Object.values(pkg.tests).map(({ id }) => [id, id] as const), ...numbersOutside(locked.map(({ id }) => id))])

  const runsOf = (results: readonly TestedRun[]): Map<string, TestedRun[]> => {
    const byTest = Map.groupBy(results, ({ test }) => test)
    for (const id of byTest.keys()) if (!names.has(id)) throw new RangeError(`There is a result of "${id}", and the test set has no such case.`)
    return byTest
  }
  const alone = teamsOf(pkg).length === 0 ? undefined : aloneOf(oneAgent)
  function aloneOf({ outcome, message, results = [] }: NonNullable<ReportInput['oneAgent']> = { outcome: 'not_compared', message: null }): OneAgentPart {
    const runs = runsOf(results)
    return { outcome, message: message === null ? null : cut(message, 2_000), cases: set.flatMap(({ test }) => (runs.has(test.id) ? [{ id: names.get(test.id)!, runs: runs.get(test.id)!.map(bare) }] : [])) }
  }
  const casesWith = (results: readonly TestedRun[]): ReportCase[] => {
    const mine = runsOf(results)
    return set.map(({ test, locked: isLocked }) => ({
      id: names.get(test.id)!,
      title: isLocked ? null : test.title,
      must: test.must ?? true,
      locked: isLocked,
      runs: (mine.get(test.id) ?? []).map((run) => runOf(run, isLocked)),
    }))
  }
  const partOf = ({ reserveFor, models, firstRunAt, lastRunAt, results, before }: PartInput): ReportPart => {
    const old = before && runsOf(before.results)
    const judges = before ? judgedBefore(casesWith(before.results)) : undefined
    const part = {
      cases: casesWith(results),
      before: before && { version: before.version, digest: before.digest, cases: set.map(({ test }) => ({ id: names.get(test.id)!, runs: (old!.get(test.id) ?? []).map(bare) })), ...(judges && { judges }) },
    }
    return { reserve_for: reserveFor ?? null, models, first_run_at: firstRunAt.toISOString(), last_run_at: lastRunAt.toISOString(), ...part, decision: decide(part, rules, [], seed, reserveFor === undefined ? alone : undefined) }
  }
  const levelsOf = ({ role, models, sureFrom, requests, firstRunAt, lastRunAt, results }: LevelsInput): LevelsPart => {
    const cases = casesWith(results)
    return { role, models, sure_from: sureFrom, requests, first_run_at: firstRunAt.toISOString(), last_run_at: lastRunAt.toISOString(), cases, decision: decide({ cases, before: null }, rules, [], seed) }
  }
  const made = parts.map(partOf)
  return ReportSchema.parse({
    format: REPORT_FORMAT,
    package: { name: pkg.manifest.name, version: pkg.manifest.version, digest },
    result: mainPart({ parts: made })?.decision.result,
    made_at: madeAt.toISOString(),
    made_by: madeBy,
    program,
    test_set: { digest: await testSetDigest(set, pkg.judges), cases: set.length, must: set.filter(({ test }) => test.must ?? true).length, locked: locked.length },
    tools: await toolDigests(pkg),
    seeds: { comparison: seed },
    rules,
    exceptions: [],
    parts: made,
    ...(alone && { one_agent: alone }),
    ...(levels.length > 0 && { levels: levels.map(levelsOf) }),
  } satisfies Record<Exclude<keyof TestReportFile, 'one_agent' | 'levels'>, unknown>)
}

/** What a run was, without what failed in it. */
const bare = ({ result, costUsd, ms, judges }: TestedRun) => ({ result, cost_usd: costUsd, ms, ...worstIn(judges) })
/** Only where a judge says how bad its results are: a report without one is what it always was. */
function worstIn(judges: readonly JudgeResult[] = []): { severity?: ReportRun['severity'] } {
  const said = judges.flatMap(({ severity }) => (severity === undefined ? [] : [severity]))
  return said.length === 0 ? {} : { severity: worstOf(said) }
}

function runOf({ result, costUsd, ms, failures, problem, judges = [], alike, each }: TestedRun, isLocked: boolean): ReportRun {
  const said = (message: string): string | null => (isLocked ? null : short(message))
  return {
    result,
    cost_usd: costUsd,
    ms,
    ...(failures.length > 0 && { failures: failures.slice(0, 100).map(({ check, forbidden, step, message }) => ({ check, ...(forbidden && { forbidden: true as const }), step: isLocked ? null : step, message: said(message) })) }),
    ...(problem && { problem: { code: problem.code, message: said(problem.message) } }),
    // the name of a judge and its reason say what a locked case is about. What came out of the run stands there anyway
    ...(judges.length > 0 && !isLocked && { judges: judges.map(judgedOf) }),
    ...worstIn(judges),
    ...(alike && !isLocked && { alike: alikeOf(alike) }),
    ...(each && !isLocked && { variants: each.map(inVariant) }),
  }
}

const inVariant = ({ variant, title, result, failures, problem }: NonNullable<TestedRun['each']>[number]): ReportInVariant => ({
  variant, title, result, ...(result !== 'passed' && { message: short(failures[0]?.message ?? problem?.message ?? 'Nobody knows why.') }),
})

const judgedOf = ({ judge, title, version, result, least, most, goodFrom, severity, reason, asked, costUsd }: JudgeResult): ReportJudged => ({
  judge, title, ...(version !== null && { version }), result, least, most, good_from: goodFrom, ...(severity !== undefined && { severity }), reason: short(reason), asked, cost_usd: costUsd,
})

function alikeOf({ runs, costUsd, compared }: GroupsOfTest): ReportAlike {
  return {
    runs, cost_usd: costUsd,
    compared: compared.map((one) => {
      const { id, title, groups, most, verdict, cases, leftOut, needed, results, differences, differs } = one
      const message = sayCompared(title, groups, one, most)
      return {
        id, title, groups: groups.map((group) => ({ id: group.id, title: group.title })), verdict, message: message === null ? null : cut(message, 2_000), most_difference: most,
        cases, left_out: leftOut.length, needed,
        results: results.slice(0, COMPARED_KEPT.results).map(({ what, value, isShare, of }) => ({ what, value: value && short(value), share: isShare, of })),
        differences: differences.slice(0, COMPARED_KEPT.differences).map(({ what, value, more, less, ofMore, ofLess, difference }) => ({ what, value: value && short(value), more, less, of_more: ofMore, of_less: ofLess, difference })),
        uneven: differs.length,
        uneven_cases: differs.slice(0, COMPARED_KEPT.cases).map(({ case: name, got }) => ({ case: name, got: got.map(({ group, what }) => ({ group, what: short(what) })) })),
      }
    }),
  }
}

const cut = (message: string, most: number): string => (message.length <= most ? message || '-' : `${message.slice(0, most - 1).toWellFormed()}…`)
const short = (message: string): string => cut(message, LONGEST_MESSAGE)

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
  const parts = report.parts.map((part) => (part.reserve_for === null ? { ...part, decision: decide(part, report.rules, exceptions, report.seeds.comparison, report.one_agent) } : part))
  return ReportSchema.parse({ ...report, exceptions, parts, result: mainPart({ parts }).decision.result })
}
