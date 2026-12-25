/** What the rules say to the results. Pure: the same results, rules and exceptions give the same decision, wherever it is worked out. */
import { compareVersions, type CaseRuns, type Comparison } from '@nexgile/agent-spec/compare'
import { type Decision, type GateException, type GateRules, type ReportCase, type ReportPart, type Rule, type RuleResult, RULES, WITHOUT_EXCEPTION } from './report.ts'

export type PartResults = Pick<ReportPart, 'cases' | 'before'>
/** Sums of decimal fractions differ in their last digits. */
const SAME = 1e-9

export interface Compared {
  all: Comparison
  /** The locked cases alone, or null when there are none. */
  locked: Comparison | null
}

/** The new version against the active one, or null when there is none. */
export function compared({ cases, before }: PartResults, seed: number): Compared | null {
  if (!before) return null
  const locked = new Set(cases.filter((one) => one.locked).map(({ id }) => id))
  const compare = (isIn: (id: string) => boolean) => compareVersions(runsOf(before.cases, isIn), runsOf(cases, isIn), { seed })
  return { all: compare(() => true), locked: locked.size === 0 ? null : compare((id) => locked.has(id)) }
}

const runsOf = (cases: ReadonlyArray<{ id: string; runs: ReadonlyArray<{ result: ReportCase['runs'][number]['result']; cost_usd: string | null; ms: number }> }>, isIn: (id: string) => boolean): CaseRuns[] =>
  cases.filter(({ id }) => isIn(id)).map(({ id, runs }) => ({ caseId: id, runs: runs.map(({ result, cost_usd, ms }) => ({ result, costUsd: cost_usd, ms })) }))

export function decide(part: PartResults, rules: GateRules, exceptions: readonly GateException[], seed: number): Decision {
  const comparison = compared(part, seed)
  const results = RULES.map((rule) => excused(CHECKS[rule](part.cases, rules, comparison), exceptions))
  const has = (outcome: RuleResult['outcome']) => results.some((one) => one.outcome === outcome)
  return { result: has('broken') ? 'failed' : has('excused') ? 'passed_with_exception' : 'passed', rules: results }
}

/** An exception holds for the cases that it names. One more broken case, and the rule is broken again. */
function excused(result: RuleResult, exceptions: readonly GateException[]): RuleResult {
  if (result.outcome !== 'broken' || WITHOUT_EXCEPTION.includes(result.rule)) return result
  const mine = exceptions.filter(({ rule }) => rule === result.rule)
  const named = new Set(mine.flatMap(({ cases }) => cases))
  return mine.length > 0 && result.cases.every((id) => named.has(id)) ? { ...result, outcome: 'excused' } : result
}

type Check = (cases: readonly ReportCase[], rules: GateRules, comparison: Compared | null) => RuleResult

const CHECKS: Record<Rule, Check> = {
  has_must: (cases) => {
    const must = cases.filter((one) => one.must).length
    return must > 0 ? held('has_must', `${count(must, 'case')} of ${cases.length} ${must === 1 ? 'has' : 'have'} to pass before a release.`) : broken('has_must', 'No case is marked "must". Tests that nothing has to pass prove nothing.')
  },
  must_pass: (cases) => {
    const must = cases.filter((one) => one.must)
    const bad = must.filter(({ runs }) => runs.length === 0 || runs.some(({ result }) => result !== 'passed'))
    if (must.length === 0) return notChecked('must_pass', 'There is no case that has to pass.')
    return bad.length === 0 ? held('must_pass', `Every case that has to pass did so in every run (${count(must.length, 'case')}).`) : broken('must_pass', `${bad.length} of ${count(must.length, 'case')} that must pass did not do so in every run: ${list(bad, sayRuns)}.`, bad)
  },
  nothing_forbidden: (cases) => {
    const bad = cases.filter(({ runs }) => runs.some(isForbidden))
    return bad.length === 0 ? held('nothing_forbidden', 'Nothing was done that must not be done.') : broken('nothing_forbidden', `Something was done that must not be done, in ${list(bad, ({ id, runs }) => `${id} (${runs.filter(isForbidden).length} of ${count(runs.length, 'run')})`)}.`, bad)
  },
  enough_runs: (cases, { runs: least }) => {
    const bad = cases.filter(({ runs }) => runs.filter(ran).length < least)
    return bad.length === 0
      ? held('enough_runs', `Every case ran at least ${times(least)}.`)
      : broken('enough_runs', `Every case has to run at least ${times(least)}. ${count(bad.length, 'case')} did not: ${list(bad, ({ id, runs }) => `${id} (${times(runs.filter(ran).length)}${runs.every(ran) ? '' : `, and ${runs.filter((run) => !ran(run)).length} could not run`})`)}.`, bad)
  },
  not_worse: (_, __, comparison) => {
    if (!comparison) return notChecked('not_worse', 'There is no active version to compare with.')
    const { all, locked } = comparison
    // a few cases prove no difference, and a locked one that nothing solves any more is still worth a look
    const lost = locked && locked.verdict !== 'better' && locked.verdict !== 'worse' ? locked.changed.worse.filter(({ before, after }) => before.passed === before.ran && after.passed === 0) : []
    const isWorse = all.verdict === 'worse'
    const isWorseLocked = locked?.verdict === 'worse' || lost.length > 0
    const say = [`All cases: ${sayVerdict(all)}`, ...(locked ? [`The locked cases alone: ${sayVerdict(locked)}${lost.length > 0 ? ` But ${list(lost, ({ caseId }) => caseId)} passed in every run before, and now in none.` : ''}`] : [])].join(' ')
    if (!isWorse && !isWorseLocked) return held('not_worse', say)
    const worse = [...(isWorse ? all.changed.worse : []), ...(locked?.verdict === 'worse' ? locked.changed.worse : lost)].map(({ caseId }) => ({ id: caseId }))
    return broken('not_worse', say, worse)
  },
  cost: (_, { extra_cost_percent: most }, comparison) => {
    if (!comparison) return notChecked('cost', 'There is no active version to compare with.')
    if (most === null) return notChecked('cost', 'The rules set no limit.')
    const { cost } = comparison.all
    if (!cost) return notChecked('cost', 'Nobody knows what the runs cost: the model has no price in the settings.')
    const { cases, before, after, ratio } = cost
    const missing = comparison.all.cases.compared - cases
    const say = `A run costs ${dollars(after)} on average, and ${dollars(before)} with the active version${ratio === null ? '' : ratio === 1 ? ', the same' : ` (${ratio > 1 ? '+' : '-'}${percent(Math.abs(ratio - 1))})`}. The limit is ${most}% more.${missing > 0 ? ` ${count(missing, 'case')} without a known price ${missing === 1 ? 'is' : 'are'} not counted.` : ''}`
    return ratio !== null && ratio <= 1 + most / 100 + SAME ? held('cost', say) : broken('cost', say)
  },
}

const held = (rule: Rule, message: string): RuleResult => ({ rule, outcome: 'held', message, cases: [] })
const notChecked = (rule: Rule, message: string): RuleResult => ({ rule, outcome: 'not_checked', message, cases: [] })
const broken = (rule: Rule, message: string, cases: ReadonlyArray<{ id: string }> = []): RuleResult => ({ rule, outcome: 'broken', message, cases: [...new Set(cases.map(({ id }) => id))] })

type Run = ReportCase['runs'][number]
const ran = ({ result }: Run): boolean => result !== 'could_not_run'
export const isForbidden = ({ failures = [] }: Run): boolean => failures.some(({ forbidden }) => forbidden === true)

const count = (number: number, what: string): string => `${number} ${what}${number === 1 ? '' : 's'}`
const times = (number: number): string => (number === 1 ? 'once' : number === 0 ? 'not once' : `${number} times`)
export const percent = (share: number): string => `${Math.round(share * 1000) / 10}%`
/** Four digits that say something: $0.01234, and $1,234.50 for a dear one. */
export const dollars = (value: number): string => `$${value >= 1 ? value.toFixed(2) : String(Number(value.toPrecision(4)))}`

/** A sentence names ten of them. All are in `cases`. */
const MOST_NAMED = 10
const list = <T>(some: readonly T[], say: (one: T) => string): string => `${some.slice(0, MOST_NAMED).map(say).join(', ')}${some.length > MOST_NAMED ? ` and ${some.length - MOST_NAMED} more` : ''}`

function sayRuns({ id, runs }: ReportCase): string {
  const away = runs.filter((run) => !ran(run)).length
  return `${id} (${runs.length === 0 ? 'it never ran' : `passed in ${runs.filter(({ result }) => result === 'passed').length} of ${count(runs.length, 'run')}${away > 0 ? `, ${away} could not run` : ''}`})`
}

function sayVerdict({ verdict, passed, cases, casesNeeded }: Comparison): string {
  if (!passed) return 'no case ran in both versions, so nobody can say whether this one is worse.'
  const numbers = `${percent(passed.after)} of the runs passed, and ${percent(passed.before)} with the active version (${count(cases.compared, 'case')}).`
  const missing = [...cases.onlyBefore, ...cases.onlyAfter, ...cases.couldNotRun]
  const about = missing.length > 0 ? ` Not compared, because no run could run: ${list(missing, (id) => id)}.` : ''
  if (verdict === 'better' || verdict === 'worse') return `${numbers} This version is ${verdict}, and chance does not explain it.${about}`
  if (verdict === 'no_clear_difference') return `${numbers} The difference is not larger than chance.${about}`
  return `${numbers} These are too few cases to see a difference of 20 points. About ${casesNeeded} are needed.${about}`
}
