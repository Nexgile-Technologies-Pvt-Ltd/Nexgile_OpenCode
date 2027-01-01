/** What the rules say to the results. Pure: the same results, rules and exceptions give the same decision, wherever it is worked out. */
import { compareVersions, type CaseRuns, type Comparison } from '../compare/index.ts'
import { worstOfRun } from './judges.ts'
import { type Decision, type GateException, type GateRules, type OneAgentPart, type ReportCase, type ReportPart, type Rule, type RuleResult, WITHOUT_EXCEPTION } from './report.ts'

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

/** The team against one agent alone, on the cases that both ran. Null when the one agent did not run. */
export function comparedWithOneAgent({ cases }: Pick<PartResults, 'cases'>, alone: OneAgentPart | undefined, seed: number): Comparison | null {
  if (alone?.outcome !== 'compared') return null
  return compareVersions(runsOf(alone.cases), runsOf(cases), { seed })
}

const runsOf = (cases: ReadonlyArray<{ id: string; runs: ReadonlyArray<{ result: ReportCase['runs'][number]['result']; cost_usd: string | null; ms: number }> }>, isIn: (id: string) => boolean = () => true): CaseRuns[] =>
  cases.filter(({ id }) => isIn(id)).map(({ id, runs }) => ({ caseId: id, runs: runs.map(({ result, cost_usd, ms }) => ({ result, costUsd: cost_usd, ms })) }))

/** `alone`: how one agent did. Left out where nobody asks: when only one agent works on a case, and in the part of a reserve model. */
export function decide(part: PartResults, rules: GateRules, exceptions: readonly GateException[], seed: number, alone?: OneAgentPart): Decision {
  const comparison = compared(part, seed)
  const all = [...Object.values(CHECKS).flatMap((check) => check(part.cases, rules, comparison, part.before) ?? []), ...(alone ? [betterThanOneAgent(alone, comparedWithOneAgent(part, alone, seed))] : [])]
  const results = all.map((result) => excused(result, exceptions))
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

/** Null: this report has no such rule. */
type Check = (cases: readonly ReportCase[], rules: GateRules, comparison: Compared | null, before: PartResults['before']) => RuleResult | null

/** In the order in which a report names them. */
const CHECKS: Record<Exclude<Rule, 'better_than_one_agent'>, Check> = {
  has_must: (cases) => {
    const must = cases.filter((one) => one.must).length
    if (cases.length === 0) return broken('has_must', 'The package has no tests, so nothing is proved. It needs at least one that has to pass.')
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
  no_critical: (cases, _, __, before) => {
    // a report from before says nothing about it, and neither does this one then: the same file gives the same decision everywhere
    if (!cases.some(({ runs }) => runs.some((run) => worstOfRun(run) !== undefined))) return null
    const bad = cases.filter(({ runs }) => runs.some(isCritical))
    if (bad.length === 0) return held('no_critical', 'No judge found something critical.')
    const isNew = ({ id }: ReportCase): boolean => before === null || !before.cases.some((one) => one.id === id && one.runs.some(isCritical))
    const fresh = before === null ? 0 : bad.filter(isNew).length
    return broken('no_critical', `Judges found something critical in ${count(bad.length, 'case')}${fresh === 0 ? '' : fresh === bad.length ? ', and nothing critical there with the active version' : `, in ${fresh} of them not with the active version`}: ${list(bad, sayCritical)}. A good average does not make up for it.`, bad)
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
    const say = [`All cases: ${sayVerdict(all)}`, ...(locked ? [`The cases outside the package alone: ${sayVerdict(locked)}${lost.length > 0 ? ` But ${list(lost, ({ caseId }) => caseId)} passed in every run before, and now in none.` : ''}`] : [])].join(' ')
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

/** A team costs more and can lose something at each handover, so it has to solve more. When it is only faster or cheaper, a person says that this is enough. */
function betterThanOneAgent(alone: OneAgentPart, comparison: Comparison | null): RuleResult {
  const rule = 'better_than_one_agent'
  const why = alone.message ? ` ${alone.message}` : ''
  if (alone.outcome === 'not_possible') return notChecked(rule, `One agent alone cannot do this work.${why}`)
  if (!comparison) return broken(rule, `Several agents work on a case, and nobody has compared them with one agent alone.${why}`)
  const { verdict, passed, everyRun, cost, time, cases, casesNeeded } = comparison
  if (!passed || !everyRun) return broken(rule, `No case ran with the team and with one agent, so nobody can say whether the team is better.${why}`)
  const numbers = [
    `${percent(passed.after)} of the runs passed with the team, and ${percent(passed.before)} with one agent alone (${count(cases.compared, 'case')}).`,
    `Solved in every run: ${percent(everyRun.after)} and ${percent(everyRun.before)}.`,
    ...(cost ? [`A run costs ${dollars(cost.after)} and ${dollars(cost.before)},`] : []),
    ...(time ? [`${cost ? 'and' : 'A run'} takes ${seconds(time.after.median)} and ${seconds(time.before.median)}.`] : []),
  ].join(' ')
  const say: Record<Comparison['verdict'], string> = {
    better: 'The team is better, and chance does not explain it.',
    worse: 'The team is worse, and chance does not explain it.',
    no_clear_difference: 'The difference is not larger than chance.',
    too_few_cases: `These are too few cases to see a difference of 20 points. About ${casesNeeded} are needed.`,
  }
  return (verdict === 'better' ? held : broken)(rule, `${numbers} ${say[verdict]}${why}`)
}

const held = (rule: Rule, message: string): RuleResult => ({ rule, outcome: 'held', message, cases: [] })
const notChecked = (rule: Rule, message: string): RuleResult => ({ rule, outcome: 'not_checked', message, cases: [] })
const broken = (rule: Rule, message: string, cases: ReadonlyArray<{ id: string }> = []): RuleResult => ({ rule, outcome: 'broken', message, cases: [...new Set(cases.map(({ id }) => id))] })

type Run = ReportCase['runs'][number]
const ran = ({ result }: Run): boolean => result !== 'could_not_run'
const isCritical = (run: Pick<Run, 'severity' | 'judges'>): boolean => worstOfRun(run) === 'critical'
export const isForbidden = ({ failures = [] }: Run): boolean => failures.some(({ forbidden }) => forbidden === true)

const count = (number: number, what: string): string => `${number} ${what}${number === 1 ? '' : 's'}`
const times = (number: number): string => (number === 1 ? 'once' : number === 0 ? 'not once' : `${number} times`)
export const percent = (share: number): string => `${Math.round(share * 1000) / 10}%`
/** Four digits that say something: $0.01234, and $1,234.50 for a dear one. */
export const dollars = (value: number): string => `$${value >= 1 ? value.toFixed(2) : String(Number(value.toPrecision(4)))}`

/** 0.9 s, 12 s, 4.5 min: a person compares them, and nobody calculates with them. */
export const seconds = (ms: number): string => (ms < 9_950 ? `${(ms / 1000).toFixed(1)} s` : ms < 120_000 ? `${Math.round(ms / 1000)} s` : `${(ms / 60_000).toFixed(1)} min`)

/** A sentence names ten of them. All are in `cases`. */
const MOST_NAMED = 10
const list = <T>(some: readonly T[], say: (one: T) => string): string => `${some.slice(0, MOST_NAMED).map(say).join(', ')}${some.length > MOST_NAMED ? ` and ${some.length - MOST_NAMED} more` : ''}`

/** `who-else (Leaks nothing, in 1 of 3 runs)`. Of a locked case only its number. */
function sayCritical({ id, runs }: ReportCase): string {
  const those = runs.filter(isCritical)
  const judges = [...new Set(those.flatMap(({ judges: said = [] }) => said.flatMap(({ title, severity }) => (severity === 'critical' ? [title] : []))))]
  return `${id} (${[...(judges.length > 0 ? [judges.join(' and ')] : []), `in ${those.length} of ${count(runs.length, 'run')}`].join(', ')})`
}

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
