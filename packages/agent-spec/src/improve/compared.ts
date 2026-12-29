/** Before and after a proposed change, side by side, with what got worse first (QUA-5). The page and the Runtime count with the same functions. */
import type { ImproveState, TriedRun, TriedTest, Way } from './orders.ts'

/** What several runs of one test say together. Null: nobody knows. */
export function resultOf(runs: readonly TriedRun[]): boolean | null {
  const good = runs.filter(({ result }) => result === 'good').length
  const bad = runs.filter(({ result }) => result === 'not_good').length
  // where they stand against each other, it is not good: it fails for one of two people
  return good + bad === 0 ? null : good > bad
}

/** Whether one more look is needed, because the two sides differ. */
export const differs = ({ before, after }: Pick<TriedTest, 'before' | 'after'>): boolean => {
  const [was, is] = [resultOf(before), resultOf(after)]
  return was !== null && is !== null && was !== is
}

export interface Passed {
  good: number
  of: number
}
export interface Sides<T> {
  before: T
  after: T
}
export interface ComparedScore extends Sides<number | null> {
  judge: string
}

export interface ComparedChange {
  /** Was good before, and is not any more. */
  fell: TriedTest[]
  /** Was not good before, and is now. */
  repaired: TriedTest[]
  /** The tests of the package that ran on both sides. */
  tests: Sides<Passed>
  /** The cases of the groups that an earlier change has repaired. */
  others: Sides<Passed>
  /** The cases of the group that ran on both sides. */
  cases: Sides<Passed>
  /** Cases of the group that ran on both sides, and of which nobody knows on one of them whether they are good: no judge answered, or they did not come to an end. They count nowhere. */
  unjudged: number
  /** From 0 to 100, the average of the cases and the tests that have one on both sides. */
  scores: ComparedScore[]
  /** Average of one case or test, of those that ran on both sides. Null: none did. */
  usd: Sides<number> | null
  ms: Sides<number> | null
  /**
   * - `worse`: something that was good is not any more;
   * - `better`: nothing fell, and more cases of the group are good;
   * - `same`: nothing fell, and no more cases of the group are good;
   * - `unknown`: not all of it was tried, or none of the cases of the group could be judged.
   */
  verdict: 'better' | 'worse' | 'same' | 'unknown'
  isComplete: boolean
}

const ran = (one: TriedRun | undefined): one is TriedRun => one !== undefined && (one.result === 'good' || one.result === 'not_good')
const average = (numbers: readonly number[]): number => numbers.reduce((all, one) => all + one, 0) / numbers.length

/** The proposed way beside the version as it is. Without a best way, everything that is known until now. */
export function compareChange(state: ImproveState): ComparedChange {
  const way: Way | undefined = state.best === null ? undefined : state.ways?.[state.best]
  const cases = state.before.flatMap((before, at) => (ran(before) && ran(way?.runs[at]) ? [{ before: [before], after: [way!.runs[at]!] }] : []))
  const unjudged = state.before.filter(({ result }, at) => result !== 'not_there' && way?.runs[at] !== undefined).length - cases.length
  const tests = state.tests.filter((one) => resultOf(one.before) !== null && resultOf(one.after) !== null)
  const of = (list: ReadonlyArray<Pick<TriedTest, 'before' | 'after'>>): Sides<Passed> => {
    const good = (side: 'before' | 'after') => ({ good: list.filter((one) => resultOf(one[side]) === true).length, of: list.length })
    return { before: good('before'), after: good('after') }
  }
  const fell = tests.filter((one) => resultOf(one.before) === true && resultOf(one.after) === false)
  const repaired = tests.filter((one) => resultOf(one.before) === false && resultOf(one.after) === true)
  const all = [...cases, ...tests]
  const both = (what: (run: TriedRun) => number): Sides<number> | null =>
    all.length === 0 ? null : { before: average(all.map(({ before }) => average(before.map(what)))), after: average(all.map(({ after }) => average(after.map(what)))) }
  const byCase = of(cases)
  const planned = state.cases.length - state.before.filter(({ result }) => result === 'not_there').length
  const isComplete = way !== undefined && state.testsOf === state.tests.length && way.runs.length === state.cases.length && planned > 0 && state.tests.every((one) => one.after.length > 0)
  return {
    fell, repaired, isComplete,
    tests: of(tests.filter((one) => one.of === 'package')),
    others: of(tests.filter((one) => one.of === 'other')),
    cases: byCase,
    unjudged,
    scores: scoresOf(all),
    usd: both(({ usd }) => Number(usd)),
    ms: both(({ ms }) => ms),
    // that something fell is known as soon as it was seen, whatever is still missing
    verdict: fell.length > 0 ? 'worse' : !isComplete || cases.length === 0 ? 'unknown' : byCase.after.good > byCase.before.good ? 'better' : 'same',
  }
}

function scoresOf(all: ReadonlyArray<Pick<TriedTest, 'before' | 'after'>>): ComparedScore[] {
  const judges = new Set(all.flatMap(({ before, after }) => [...before, ...after].flatMap(({ scores = [] }) => scores.map(({ judge }) => judge))))
  const of = (runs: readonly TriedRun[], judge: string): number[] => runs.flatMap(({ scores = [] }) => scores.filter((one) => one.judge === judge).map(({ value }) => value))
  return [...judges].sort().flatMap((judge) => {
    const pairs = all.map(({ before, after }) => [of(before, judge), of(after, judge)] as const).filter(([before, after]) => before.length > 0 && after.length > 0)
    return pairs.length === 0 ? [] : [{ judge, before: average(pairs.map(([before]) => average(before))), after: average(pairs.map(([, after]) => average(after))) }]
  })
}

/** How well a way did with the cases of the group: those that are good, less those that were good before and are not any more. */
export function worthOf(before: readonly TriedRun[], runs: readonly TriedRun[]): number {
  return runs.reduce((all, run, at) => {
    const was = before[at]?.result
    if (run.result === 'good') return all + (was === 'good' ? 0 : 1)
    return run.result === 'not_good' && was === 'good' ? all - 2 : all
  }, 0)
}
