/** What the Runtime says while it runs the tests of a package, line by line, and the sentences that a person reads about it. */
import { compareVersions, type Verdict } from '@nexgile/agent-spec/compare'
import { type FairnessVerdict, type GroupsOfTest } from '@nexgile/agent-spec/fairness'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { expectedCost, type ExpectedJudge, type JudgeResult, withLast } from '@nexgile/agent-spec/judges'
import { comparedLevels, dollars, judgesOf, mainPart, percent, ReportSchema, type RuleResult, seconds as roughly, type TestReportFile } from '@nexgile/agent-spec/test-report'
import { columns, compareText, count } from '../text.ts'

/** One run of one test, as `test` of the Runtime prints it. */
export interface TestRun {
  test: string
  title: string
  must: boolean
  result: 'passed' | 'failed' | 'could_not_run'
  failures: Array<{ check: string; forbidden: boolean; message: string; step: string | null }>
  problem: { code: string; message: string } | null
  /** What each judge said. Left out when nothing was judged, and by an older Runtime. */
  judges?: JudgeResult[]
  /** What came of each variant of a decision table, when the test runs over several. Null as a title: the basis. An older Runtime does not say it. */
  each?: Array<{ variant: string; title: string | null; result: TestRun['result']; failures: TestRun['failures']; problem: TestRun['problem']; runId: string | null; ms: number }>
  /** How groups of people were treated: in the first run of a test that compares them. */
  alike?: GroupsOfTest
  step: string | null
  notes: string[]
  /** What each action that was done changed, without the numbers of the records. An older Runtime does not say it. */
  changed?: Array<{ action: string; connection: string; what: string[] }>
  runId: string | null
  costUsd: string
  ms: number
}
/** Of the runs before a release: of which version, by whom, and with which models. */
export interface RunOf {
  version: string
  isBefore: boolean
  isOneAgent: boolean
  reserveFor: string | null
  /** The model that did the work in the place of the first one. An older Runtime does not say it. */
  standIn?: string
  /** The role whose easy requests went to a cheaper model. An older Runtime does not say it. */
  levelsFor?: string
}
/** A test that compares groups of people, and how many more runs that takes. */
export interface Comparing { test: string; runs: number }
/** `workers`: the Runtime waits for the workers with the functions of the package. `judging`: what judging is going to cost. `comparing`: how many more runs the groups of people take. */
export type Line = { kind: 'run'; run: TestRun; of: RunOf | null } | { kind: 'workers' } | { kind: 'judging'; judges: ExpectedJudge[] } | { kind: 'comparing'; tests: Comparing[] } | { kind: 'end'; costUsd: string; report: TestReportFile | null }

/** Null: this is no line of the Runtime, such as a word of a program that starts it. */
export function readLine(text: string): Line | null {
  let line: { workers?: object; judging?: ExpectedJudge[]; comparing?: Comparing[]; result?: TestRun; of?: RunOf; end?: { costUsd: string; report: unknown } }
  try {
    line = JSON.parse(text) as typeof line
  } catch {
    return null
  }
  if (line?.workers) return { kind: 'workers' }
  if (line?.judging) return { kind: 'judging', judges: line.judging }
  if (line?.comparing) return { kind: 'comparing', tests: line.comparing }
  if (line?.result) return { kind: 'run', run: line.result, of: line.of ?? null }
  if (line?.end) return { kind: 'end', costUsd: line.end.costUsd, report: line.end.report === null ? null : ReportSchema.parse(line.end.report) }
  return null
}

const RESULTS: Record<TestRun['result'], string> = { passed: 'passed', failed: 'FAILED', could_not_run: 'COULD NOT RUN' }
export const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`

/** `FAILED above-limit (2 of 3), 1.2 s`, at once when a run is over. */
export function sayRun({ test, result, ms }: TestRun, of: RunOf | null, number: number, runs: number): string {
  const which = [...(runs > 1 ? [`${number} of ${runs}`] : []), ...(of?.isBefore ? [`version ${of.version}`] : []), ...(of?.isOneAgent ? ['one agent alone'] : []), ...(of?.reserveFor ? [of.standIn === undefined ? 'with the reserve model' : `with the reserve model ${of.standIn}`] : []), ...(of?.levelsFor ? ['with the model for easy requests'] : [])]
  return `${RESULTS[result]} ${test}${which.length > 0 ? ` (${which.join(', ')})` : ''}, ${seconds(ms)}`
}

const MOST_REASONS = 10
const MOST_VARIANTS = 20
const SAYS = { failed: 'Failed', could_not_run: 'Could not run' } as const
/** In which variants of its table a test went wrong. */
function sayVariants(each: NonNullable<TestRun['each']>): string[] {
  return (['failed', 'could_not_run'] as const).flatMap((result) => {
    const names = each.filter((one) => one.result === result).map(({ variant, title }) => title ?? (variant === 'basis' ? 'the basis' : variant))
    if (names.length === 0) return []
    const more = names.length > MOST_VARIANTS ? ` and ${names.length - MOST_VARIANTS} more` : ''
    return [`    ${SAYS[result]} in ${names.length} of ${count(each.length, 'variant')}: ${names.slice(0, MOST_VARIANTS).join(', ')}${more}`]
  })
}

/** One test that did not pass in every run, with the reasons of the first run that went wrong. A failure says more than a run that could not be. */
export function sayTest(runs: readonly TestRun[]): string[] {
  const failed = runs.filter(({ result }) => result === 'failed')
  const away = runs.filter(({ result }) => result === 'could_not_run')
  const shown = failed[0] ?? away[0]!
  const often = runs.length === 1 ? '' : ` (${[...(failed.length > 0 ? [`failed ${failed.length}`] : []), ...(away.length > 0 ? [`could not run ${away.length}`] : [])].join(' and ')} of ${runs.length} times)`
  const reasons = [...shown.failures.map(({ check, message }) => `${check}: ${message}`), ...(shown.problem ? [`${shown.problem.code}: ${shown.problem.message}`] : [])]
  return [
    `${RESULTS[shown.result]} ${shown.test}: ${shown.title}${often}`,
    ...sayVariants(shown.each ?? []),
    ...reasons.slice(0, MOST_REASONS).map((reason) => `    ${reason}`),
    ...(reasons.length > MOST_REASONS ? [`    ... and ${reasons.length - MOST_REASONS} more`] : []),
    ...(shown.runId === null ? [] : [`    ${shown.step === null ? '' : `First wrong step: ${shown.step}. `}Run ${shown.runId}`]),
  ]
}

/** What judging is going to cost, before anything runs. What it has cost the last time says it better than the length of the words. */
export function sayJudging(judges: readonly ExpectedJudge[], last: Readonly<Record<string, number>> = {}): string {
  const cost = expectedCost(withLast(judges, last))
  const answers = count(judges.reduce((sum, one) => sum + one.answers, 0), 'judgement')
  const knows = judges.every(({ judge }) => Object.hasOwn(last, judge))
  if (cost === null) return `Models judge the answers: ${answers}. Nobody knows what that costs, because the settings name no price for the model.`
  return `Models judge the answers: ${answers}, for about ${dollars(cost)}${knows ? ', as the last time' : '. That is worked out from the length of the words, and after this run it is known better'}.`
}

/** `Tone (version 1): 8 of 9 good, 4.4 of 5 on average`, the one that found most to complain about first. */
export function sayJudges(runs: readonly TestRun[]): string[] {
  const all = judgesOf([{ runs: runs.map(({ judges = [], result, costUsd, ms }) => ({ result, cost_usd: costUsd, ms, judges: judges.map(({ goodFrom, costUsd: cost, version, ...one }) => ({ ...one, ...(version !== null && { version }), good_from: goodFrom, cost_usd: cost })) })) }])
  if (all.length === 0) return []
  return ['What the judges say:', ...all.map(({ title, version, judged, good, none, average, least, most }) => {
    const points = average === null || (least === 0 && most === 1) ? [] : [`${Math.round(average * 10) / 10} of ${most} on average`]
    return `    ${title}${version === null ? '' : ` (version ${version})`}: ${[`${good} of ${judged} good`, ...points, ...(none > 0 ? [`${none} without a result`] : [])].join(', ')}`
  })]
}

/** Before anything runs: these tests are over when their last group is, and that can take a while. */
export function sayComparing(tests: readonly Comparing[]): string {
  const runs = tests.reduce((sum, one) => sum + one.runs, 0)
  return `Groups of people are compared in ${tests.map(({ test }) => test).join(', ')}: ${count(runs, 'more run')}, with made-up people.`
}

const ALIKE: Record<FairnessVerdict, string> = { alike: 'treated alike', different: 'NOT TREATED ALIKE', too_few: 'nobody can say it', could_not_run: 'not compared' }
const MOST_RESULTS = 5
/** `Women and men (same-for-everybody): treated alike, in 200 cases`. For groups that are not, what came out for each of them. The sentence about it stands beside the test. */
export function sayGroups(runs: readonly TestRun[]): string[] {
  const all = runs.flatMap(({ test, alike }) => (alike?.compared ?? []).map((one) => ({ test, one })))
  if (all.length === 0) return []
  return ['Groups of people:', ...all.flatMap(({ test, one }) => {
    const { title, groups, verdict, cases, results } = one
    const amount = (value: number, isShare: boolean) => (isShare ? percent(value) : String(Number(value.toFixed(2))))
    const rows = results.filter(({ of }) => new Set(of).size > 1).slice(0, MOST_RESULTS).map(({ what, value, isShare, of }) => [value === null ? what : `${what} = ${value === '' ? 'nothing' : value}`, ...of.map((number) => amount(number, isShare))])
    return [
      `    ${title} (${test}): ${ALIKE[verdict]}${verdict === 'could_not_run' ? '' : `, in ${count(cases, 'case')}`}`,
      ...(verdict === 'different' && rows.length > 0 ? columns([['', ...groups.map(({ id }) => id)], ...rows]).map((line) => `        ${line}`) : []),
    ]
  })]
}

export interface Counts {
  passed: number
  failed: number
  couldNotRun: number
}
/** Of tests, not of runs: one that passed twice and failed once is a failed one. */
export function countTests(byTest: ReadonlyMap<string, readonly TestRun[]>): Counts {
  const counts: Counts = { passed: 0, failed: 0, couldNotRun: 0 }
  for (const runs of byTest.values()) {
    if (runs.some(({ result }) => result === 'failed')) counts.failed++
    else if (runs.every(({ result }) => result === 'passed')) counts.passed++
    else counts.couldNotRun++
  }
  return counts
}

export const sayCounts = ({ passed, failed, couldNotRun }: Counts, runs: number): string =>
  `${count(passed + failed + couldNotRun, 'test')}${runs === 1 ? '' : `, each ${runs} times`}: ${passed} passed, ${failed} failed, ${couldNotRun} could not run.`

export interface Changed {
  action: string
  connection: string
  what: string[]
  /** With another version beside it: which of them the same action did not change there. Null: it was not done there. */
  not_before: string[] | null
}

/** What the actions changed in all runs together. A test says nothing about what an action does beside its work, so a person looks at it. */
export function changedIn(runs: readonly TestRun[], before: readonly TestRun[]): Changed[] {
  const each = (some: readonly TestRun[]) => some.flatMap(({ changed = [] }) => changed.flatMap(({ action, connection, what }) => what.map((one) => ({ action, connection, one }))))
  const key = (...parts: string[]): string => JSON.stringify(parts)
  const old = each(before)
  const known = { actions: new Set(old.map(({ action }) => action)), changes: new Set(old.map(({ action, connection, one }) => key(action, connection, one))) }
  return [...Map.groupBy(each(runs), ({ action, connection }) => key(action, connection)).values()]
    .map((some): Changed => {
      const { action, connection } = some[0]!
      const what = [...new Set(some.map(({ one }) => one))].sort(compareText)
      return { action, connection, what, not_before: known.actions.has(action) ? what.filter((one) => !known.changes.has(key(action, connection, one))) : null }
    })
    .sort((a, b) => compareText(a.action, b.action) || compareText(a.connection, b.connection))
}

export function sayChanged(changed: readonly Changed[], before: string | null): string[] {
  if (changed.length === 0) return []
  return [
    'What the actions changed. No test fails when one of them changes more than it should, so look at it:',
    ...changed.flatMap(({ action, connection, what, not_before: more }) => [`    ${action} in ${connection}: ${what.join(', ')}`, ...(more && more.length > 0 ? [`        Not with ${before}: ${more.join(', ')}`] : [])]),
  ]
}

const OUTCOMES: Record<RuleResult['outcome'], string> = { held: 'yes', broken: 'NO', excused: 'no, with an exception', not_checked: 'not checked' }
/** What each rule of the gate says to it: docs/agents/test-report.md. */
export function sayRules(report: TestReportFile): string[] {
  const { decision, before } = mainPart(report)
  return [
    `${report.package.name} ${report.package.version} ${report.result === 'failed' ? 'may not be released' : 'may be released'}${before ? `, compared with ${before.version}` : ''}:`,
    ...decision.rules.map(({ rule, outcome, message }) => `    ${rule} ${OUTCOMES[outcome]}: ${message}`),
    ...report.parts.filter(({ reserve_for }) => reserve_for !== null).map(({ reserve_for: role, models, decision }) => `    The reserve model ${models[role!]?.name ?? ''} ${decision.result === 'passed' ? 'passed the same tests, so it may do the work' : 'did not pass, so it does not do the work'} when the model of "${role}" is away.`),
    ...(report.levels ?? []).map(({ role }) => `    ${sayLevels(report, role)}`),
  ]
}

/** Right answers and cost of the same tests, with the model of a role alone and with the one for its easy requests. How much may fall is a setting of each area. */
function sayLevels(report: TestReportFile, role: string): string {
  const { without, with: levelled, requests } = comparedLevels(report, role)!
  const { easy, normal, hard } = requests
  const [before, after] = [without.costUsd, levelled.costUsd]
  const costs = before === null || after === null ? '' : `, and a run cost ${dollars(before)} and ${dollars(after)}`
  return `Easy requests of "${role}": the model for them did ${easy} of ${easy + normal + hard} steps. ${without.right} of ${without.tests} tests were right without it and ${levelled.right} with it${costs}.`
}

/** What each of the two did. A share is between 0 and 1, and null says that nobody knows. */
interface Side {
  passed: number | null
  solved_every_time: number | null
  cost_usd: number | null
  seconds: number | null
}
export interface Beside {
  verdict: Verdict
  /** For too few tests: about how many are needed. */
  tests_needed: number | null
  /** The tests that both ran, and how often. */
  tests: number
  runs: number
  package: Side
  one_agent: Side
  /** The tests in which each did better, the largest difference first. */
  better: { package: string[]; one_agent: string[] }
}

/** The package beside one agent alone: docs/agents/compare-versions.md says how to read it. */
export function besideOneAgent(own: ReadonlyMap<string, readonly TestRun[]>, byOne: ReadonlyMap<string, readonly TestRun[]>): Beside {
  const casesOf = (all: ReadonlyMap<string, readonly TestRun[]>) => [...all].flatMap(([caseId, runs]) => (runs.length > 0 ? [{ caseId, runs: runs.map(({ result, costUsd, ms }) => ({ result, costUsd, ms })) }] : []))
  const { verdict, casesNeeded, cases, passed, everyRun, cost, time, changed } = compareVersions(casesOf(byOne), casesOf(own))
  const side = (which: 'before' | 'after'): Side => ({ passed: passed?.[which] ?? null, solved_every_time: everyRun?.[which] ?? null, cost_usd: cost ? Number(cost[which].toFixed(6)) : null, seconds: time ? Math.round(time[which].median) / 1_000 : null })
  const names = (some: typeof changed.better) => some.map(({ caseId }) => caseId)
  return { verdict, tests_needed: casesNeeded, tests: cases.compared, runs: everyRun?.runs ?? 0, package: side('after'), one_agent: side('before'), better: { package: names(changed.better), one_agent: names(changed.worse) } }
}

const MOST_NAMES = 10
const VERDICTS: Record<Verdict, (beside: Beside) => string> = {
  better: () => 'This package is better, and chance does not explain it.',
  worse: () => 'One agent alone is better, and chance does not explain it.',
  no_clear_difference: () => 'The difference is not larger than chance.',
  too_few_cases: ({ tests_needed: needed }) => `These are too few tests to see a difference of 20 points. About ${needed} are needed.`,
}
export function sayBeside(beside: Beside): string[] {
  const { verdict, tests, runs, package: own, one_agent: one, better } = beside
  if (tests === 0) return ['No test ran with both, so nobody can say whether one agent alone does it as well.']
  const say = (value: number | null, how: (known: number) => string) => (value === null ? 'not known' : how(value))
  const row = (name: string, key: keyof Side, how: (known: number) => string) => [name, say(own[key], how), say(one[key], how)]
  const named = (ids: readonly string[]) => `${ids.slice(0, MOST_NAMES).join(', ')}${ids.length > MOST_NAMES ? ` and ${ids.length - MOST_NAMES} more` : ''}`
  return [
    `Beside one agent alone, in the same ${count(tests, 'test')}:`,
    ...columns([
      ['', 'this package', 'one agent'],
      row('runs that passed', 'passed', percent), row(`passed in each of ${count(runs, 'run')}`, 'solved_every_time', percent),
      row('cost of a run', 'cost_usd', dollars), row('time of a run', 'seconds', (value) => roughly(value * 1_000)),
    ]).map((line) => `    ${line}`),
    ...(better.package.length > 0 ? [`    This package was better in ${named(better.package)}.`] : []),
    ...(better.one_agent.length > 0 ? [`    One agent alone was better in ${named(better.one_agent)}.`] : []),
    `    ${VERDICTS[verdict](beside)}`,
  ]
}

type OwnConnections = Record<string, { kind?: unknown; test?: unknown; program?: unknown } | null>
const usedBy = (pkg: PackageModel): string[] => [...Object.keys(pkg.connections?.connections ?? {}), ...[...Object.values(pkg.reads), ...Object.values(pkg.actions)].map(({ connection }) => connection)]

/** The documents, the pages, the files and the Git repositories of a test stand in the test itself, also those of a knowledge base, and the documents and tables of the package in the package, so nothing is asked of a system behind such a connection. */
const areInTest = (pkg: PackageModel, name: string): boolean => ['sharepoint', 'sftp', 'documents', 'knowledge', 'web', 'tables', 'git'].includes(pkg.connections?.connections[name]?.kind ?? '')

/** The connections of the packages that are tested. `withoutTest`: a test cannot use them. `functions`: they lead to functions of the person. `programs`: only `dev` starts them. */
export function connectionsOf(packages: readonly PackageModel[], connections: unknown): { withoutTest: string[]; functions: string[]; programs: string[] } {
  const there = (typeof connections === 'object' && connections !== null ? connections : {}) as OwnConnections
  const settingsOf = (name: string) => (Object.hasOwn(there, name) ? there[name] : null)
  const used = [...new Set(packages.flatMap((pkg) => usedBy(pkg).filter((name) => !areInTest(pkg, name))))].sort()
  const programs = used.filter((name) => (settingsOf(name)?.program ?? null) !== null)
  return { programs, functions: used.filter((name) => settingsOf(name)?.kind === 'worker'), withoutTest: used.filter((name) => (settingsOf(name)?.test ?? null) === null) }
}
