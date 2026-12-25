/**
 * Compares two versions that ran the same cases (EVL-2): is the new one better, worse, or can nobody say?
 *
 * A model answers differently each time, so a higher number alone says nothing. The cases are the draw, not the runs: five runs of one
 * case say more about this case and nothing about others. So everything here goes by case, and every chance comes from the seed.
 */
import { CONFIDENCE, casesNeeded, errorRateBelow, mcnemarExact } from './counts.ts'
import { randomFrom } from './random.ts'

export interface RunResult {
  /** `could_not_run`: the test itself broke, such as a business system that did not start. It says nothing about the version. */
  result: 'passed' | 'failed' | 'could_not_run'
  /** As decimal text, such as "0.0123"; null when nobody knows the price. */
  costUsd: string | null
  ms: number
}

export interface CaseRuns {
  caseId: string
  runs: readonly RunResult[]
}

export interface CompareOptions {
  /** The same seed and the same results give the same answer. */
  seed?: number
  /** How often the cases are drawn again. */
  rounds?: number
  /** A difference in the share of passed runs that nobody may miss. When fewer cases than that needs are there, the answer is `too_few_cases`. */
  matters?: number
}

export const COMPARE_DEFAULTS = { seed: 1424, rounds: 10_000, matters: 0.2 } as const

export type Verdict = 'better' | 'worse' | 'no_clear_difference' | 'too_few_cases'

/** Shares from 0 to 1, and the range in which the true difference lies with a confidence of 95%. */
export interface Shares {
  before: number
  after: number
  difference: number
  range: [low: number, high: number]
}

export interface ComparedCase {
  caseId: string
  /** `ran` leaves out the runs that could not run. */
  before: { passed: number; ran: number }
  after: { passed: number; ran: number }
}

export interface Comparison {
  verdict: Verdict
  /** For `too_few_cases`: about how many are needed to see a difference of `matters`. Otherwise null. */
  casesNeeded: number | null
  cases: {
    /** The cases that both versions have and that ran in both. Every number below is about these alone. */
    compared: number
    onlyBefore: string[]
    onlyAfter: string[]
    /** Both have them, and in one of the two no run could run. */
    couldNotRun: string[]
  }
  /** The runs of the compared cases. */
  runs: { before: RunCounts; after: RunCounts }
  /** The average over the cases of the share of their runs that passed. Null without a compared case. */
  passed: Shares | null
  /**
   * The share of the cases that are solved in every one of `runs` runs: what a customer feels. `runs` is the smallest number of runs of a
   * case, and a case with more of them counts with the chance that `runs` of them, drawn at random, all passed. So 3 runs and 5 runs can
   * be compared. A run that could not run is not a passed one here.
   */
  everyRun: (Shares & { runs: number }) | null
  /** How likely a difference at least this large is when both versions are equally good. */
  test: {
    /** `mcnemar`: one run each. `swapped`: the two versions change places within each case, in every way or in `rounds` ways. */
    kind: 'mcnemar' | 'swapped'
    p: number
    /** The cases in which the old version was better, and those in which the new one was. */
    betterBefore: number
    betterAfter: number
  }
  /** US dollars for one run, as the average over the compared cases with a known price in both versions. */
  cost: { cases: number; before: number; after: number; /** Null when it was free before and is not now. */ ratio: number | null } | null
  /** Milliseconds of a run: the median over the cases, which one run of an hour does not move, and the longest run. */
  time: { before: { median: number; longest: number }; after: { median: number; longest: number } } | null
  /** The cases that changed, the largest change first. */
  changed: { worse: ComparedCase[]; better: ComparedCase[] }
  settings: { seed: number; rounds: number; matters: number; confidence: number }
}

export interface RunCounts {
  passed: number
  failed: number
  couldNotRun: number
}

/** With fewer ways than this to swap the versions, all of them are counted, and nothing is left to chance. */
const EVERY_WAY_UP_TO = 13
/** Sums of shares such as 1/3 differ in their last bits. */
const SAME = 1e-9

interface Pair {
  caseId: string
  before: readonly RunResult[]
  after: readonly RunResult[]
}

export function compareVersions(before: readonly CaseRuns[], after: readonly CaseRuns[], options: CompareOptions = {}): Comparison {
  const { seed, rounds, matters } = { ...COMPARE_DEFAULTS, ...options }
  if (!Number.isSafeInteger(rounds) || rounds < 1000) throw new RangeError(`the rounds are a whole number of at least 1000, not ${rounds}`)
  if (!(matters > 0 && matters < 1)) throw new RangeError(`the difference that matters lies between 0 and 1, not at ${matters}`)
  const settings = { seed, rounds, matters, confidence: CONFIDENCE }

  const [old, now] = [byId(before), byId(after)]
  const both = [...old.keys()].filter((id) => now.has(id)).sort(byText)
  const pairs = both.map((caseId): Pair => ({ caseId, before: old.get(caseId)!, after: now.get(caseId)! }))
  const compared = pairs.filter((pair) => ran(pair.before).length > 0 && ran(pair.after).length > 0)
  const cases = {
    compared: compared.length,
    onlyBefore: [...old.keys()].filter((id) => !now.has(id)).sort(byText),
    onlyAfter: [...now.keys()].filter((id) => !old.has(id)).sort(byText),
    couldNotRun: pairs.filter((pair) => !compared.includes(pair)).map((pair) => pair.caseId),
  }
  const runs = { before: countRuns(compared.map((pair) => pair.before)), after: countRuns(compared.map((pair) => pair.after)) }
  if (compared.length === 0) {
    const test = { kind: 'mcnemar', p: 1, betterBefore: 0, betterAfter: 0 } as const
    return { verdict: 'too_few_cases', casesNeeded: casesNeeded({ errorRate: matters }), cases, runs, passed: null, everyRun: null, test, cost: null, time: null, changed: { worse: [], better: [] }, settings }
  }

  const passed = shares(compared.map((pair) => [passRate(pair.before), passRate(pair.after)]), seed, rounds)
  const drawn = Math.min(...compared.flatMap((pair) => [pair.before.length, pair.after.length]))
  const everyRun = { runs: drawn, ...shares(compared.map((pair) => [everyRunRate(pair.before, drawn), everyRunRate(pair.after, drawn)]), seed, rounds) }
  const test = testOf(compared, seed, rounds)

  const isClear = test.p <= 1 - CONFIDENCE && (passed.range[0] > 0 || passed.range[1] < 0)
  const halfRange = (passed.range[1] - passed.range[0]) / 2
  const least = casesNeeded({ errorRate: matters })
  // the range shrinks with the root of the number of cases; without any difference there is nothing to shrink
  const isSame = test.betterBefore + test.betterAfter === 0
  const needed = isSame ? least : Math.max(least, Math.ceil(compared.length * (halfRange / matters) * (halfRange / matters) - SAME))
  const isTooFew = !isClear && compared.length < needed
  return {
    verdict: isClear ? (passed.difference > 0 ? 'better' : 'worse') : isTooFew ? 'too_few_cases' : 'no_clear_difference',
    casesNeeded: isTooFew ? needed : null,
    cases,
    runs,
    passed,
    everyRun,
    test,
    cost: costOf(compared),
    time: { before: timeOf(compared.map((pair) => pair.before)), after: timeOf(compared.map((pair) => pair.after)) },
    changed: changedCases(compared),
    settings,
  }
}

function byId(list: readonly CaseRuns[]): Map<string, readonly RunResult[]> {
  const map = new Map<string, readonly RunResult[]>()
  for (const { caseId, runs } of list) {
    if (map.has(caseId)) throw new RangeError(`the case ${JSON.stringify(caseId)} is there twice in one version`)
    map.set(caseId, runs)
  }
  return map
}

/** By the numbers of the characters, so that the language of a machine changes nothing. */
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

const ran = (runs: readonly RunResult[]) => runs.filter((run) => run.result !== 'could_not_run')
const passes = (runs: readonly RunResult[]) => runs.filter((run) => run.result === 'passed').length
const passRate = (runs: readonly RunResult[]) => passes(runs) / ran(runs).length
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
/** Without the noise of the last bits: 0.5 and not 0.49999999999999994. */
const clean = (value: number) => Math.round(value * 1e12) / 1e12

/** The chance that `drawn` of these runs, taken at random, all passed. */
function everyRunRate(runs: readonly RunResult[], drawn: number): number {
  const good = passes(runs)
  let chance = 1
  for (let i = 0; i < drawn; i++) chance *= Math.max(0, good - i) / (runs.length - i)
  return chance
}

function countRuns(lists: ReadonlyArray<readonly RunResult[]>): RunCounts {
  const count = (result: RunResult['result']) => lists.reduce((sum, runs) => sum + runs.filter((run) => run.result === result).length, 0)
  return { passed: count('passed'), failed: count('failed'), couldNotRun: count('could_not_run') }
}

function shares(pairs: ReadonlyArray<readonly [before: number, after: number]>, seed: number, rounds: number): Shares {
  const differences = pairs.map(([before, after]) => after - before)
  return {
    before: clean(mean(pairs.map(([before]) => before))),
    after: clean(mean(pairs.map(([, after]) => after))),
    difference: clean(mean(differences)),
    range: rangeOf(differences, seed, rounds),
  }
}

/**
 * The paired bootstrap: draws as many cases as there are, with putting back, `rounds` times, and takes the middle 95% of the averages.
 * With few cases that range is a little too narrow, by the root of n / (n - 1), and this is made good. When no case differs there is
 * nothing to draw: then the range is what a run without a single difference still allows.
 */
function rangeOf(differences: readonly number[], seed: number, rounds: number): [number, number] {
  const { length } = differences
  if (differences.every((difference) => Math.abs(difference) < SAME)) {
    const most = clean(errorRateBelow({ failures: 0, cases: length }))
    return [-most, most]
  }
  if (length === 1) return [-1, 1]
  const random = randomFrom(seed)
  const list = Float64Array.from(differences)
  const averages = new Float64Array(rounds)
  for (let round = 0; round < rounds; round++) {
    let sum = 0
    for (let i = 0; i < length; i++) sum += list[Math.floor(random.share() * length)]!
    averages[round] = sum / length
  }
  averages.sort()
  const outside = Math.floor((rounds * (1 - CONFIDENCE)) / 2)
  const middle = mean(differences)
  const wider = Math.sqrt(length / (length - 1))
  const limit = (value: number) => {
    // `+ 0` makes 0 of -0
    return clean(Math.min(1, Math.max(-1, middle + (value - middle) * wider))) + 0
  }
  return [limit(averages[outside]!), limit(averages[rounds - 1 - outside]!)]
}

/**
 * When both versions are equally good, each case could as well have come out the other way round. So the versions change places within the
 * cases, and the share of the ways with a difference at least as large is the likelihood. For one run each this is McNemar's test.
 *
 * With 2 runs against 6, one failure weighs more in the version with 2. Changing places is not quite fair then: it called two equal
 * versions different in 5.2% of the comparisons. So the runs of each case are dealt anew too, and the larger likelihood counts.
 */
function testOf(pairs: readonly Pair[], seed: number, rounds: number): Comparison['test'] {
  const differences = pairs.map((pair) => passRate(pair.after) - passRate(pair.before)).filter((difference) => Math.abs(difference) >= SAME)
  const betterAfter = differences.filter((difference) => difference > 0).length
  const betterBefore = differences.length - betterAfter
  const found = { betterBefore, betterAfter }
  if (pairs.every((pair) => ran(pair.before).length === 1 && ran(pair.after).length === 1)) return { kind: 'mcnemar', p: mcnemarExact(betterBefore, betterAfter), ...found }

  const seen = Math.abs(differences.reduce((sum, difference) => sum + difference, 0)) - SAME
  const swapped = swappedAsLarge(Float64Array.from(differences), seen, seed + 1, rounds)
  const isUneven = pairs.some((pair) => ran(pair.before).length !== ran(pair.after).length)
  return { kind: 'swapped', p: isUneven ? Math.max(swapped, dealtAsLarge(pairs, seen, seed + 2, rounds)) : swapped, ...found }
}

/** What was seen is one of the ways itself, so no likelihood is 0. */
const likelihood = (asLarge: number, rounds: number) => (asLarge + 1) / (rounds + 1)

function swappedAsLarge(differences: Float64Array, seen: number, seed: number, rounds: number): number {
  const { length } = differences
  let asLarge = 0
  if (length <= EVERY_WAY_UP_TO) {
    for (let way = 0; way < 2 ** length; way++) {
      let sum = 0
      for (let i = 0; i < length; i++) sum += way & (1 << i) ? differences[i]! : -differences[i]!
      if (Math.abs(sum) >= seen) asLarge++
    }
    return asLarge / 2 ** length
  }
  const random = randomFrom(seed)
  for (let round = 0; round < rounds; round++) {
    let sum = 0
    let bits = 0
    for (let i = 0; i < length; i++) {
      if (i % 32 === 0) bits = random.bits()
      sum += bits & 1 ? differences[i]! : -differences[i]!
      bits >>>= 1
    }
    if (Math.abs(sum) >= seen) asLarge++
  }
  return likelihood(asLarge, rounds)
}

/** Puts the runs of both versions of a case together and deals them again to the two, `rounds` times. */
function dealtAsLarge(pairs: readonly Pair[], seen: number, seed: number, rounds: number): number {
  const deals = pairs.map(waysToDeal).filter((ways) => ways.length > 1)
  const random = randomFrom(seed)
  let asLarge = 0
  for (let round = 0; round < rounds; round++) {
    let sum = 0
    for (const ways of deals) {
      let left = random.share()
      let way = 0
      while (way < ways.length - 1 && left >= ways[way]!.chance) left -= ways[way++]!.chance
      sum += ways[way]!.difference
    }
    if (Math.abs(sum) >= seen) asLarge++
  }
  return likelihood(asLarge, rounds)
}

/** Every number of passed runs that the new version can get when all runs of a case are dealt again, with its chance. */
function waysToDeal({ before, after }: Pair): Array<{ chance: number; difference: number }> {
  const [old, now] = [ran(before).length, ran(after).length]
  const good = passes(before) + passes(after)
  const ways: Array<{ chance: number; difference: number }> = []
  for (let mine = Math.max(0, good - old); mine <= Math.min(now, good); mine++) {
    ways.push({ chance: (choose(now, mine) * choose(old, good - mine)) / choose(now + old, good), difference: mine / now - (good - mine) / old })
  }
  return ways
}

function choose(from: number, some: number): number {
  let ways = 1
  for (let i = 1; i <= some; i++) ways = (ways * (from - some + i)) / i
  return ways
}

const DECIMAL = /^\d{1,15}(?:\.\d{1,30})?$/

function costOfCase(caseId: string, runs: readonly RunResult[]): number | null {
  const costs = ran(runs).map(({ costUsd }) => {
    if (costUsd !== null && !DECIMAL.test(costUsd)) throw new RangeError(`the cost of a run of ${JSON.stringify(caseId)} is no amount: ${JSON.stringify(costUsd)}`)
    return costUsd === null ? null : Number(costUsd)
  })
  return costs.includes(null) ? null : mean(costs as number[])
}

function costOf(pairs: readonly Pair[]): Comparison['cost'] {
  const costs = pairs
    .map((pair) => [costOfCase(pair.caseId, pair.before), costOfCase(pair.caseId, pair.after)] as const)
    .filter((cost): cost is readonly [number, number] => cost[0] !== null && cost[1] !== null)
  if (costs.length === 0) return null
  const [before, after] = [mean(costs.map(([cost]) => cost)), mean(costs.map(([, cost]) => cost))]
  return { cases: costs.length, before, after, ratio: before > 0 ? after / before : after === 0 ? 1 : null }
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

function timeOf(lists: ReadonlyArray<readonly RunResult[]>): { median: number; longest: number } {
  const times = lists.map((runs) => ran(runs).map((run) => run.ms))
  for (const ms of times.flat()) if (!(ms >= 0 && ms < Infinity)) throw new RangeError(`the time of a run is a number of milliseconds, not ${ms}`)
  return { median: median(times.map(median)), longest: times.reduce((most, list) => list.reduce((a, b) => Math.max(a, b), most), 0) }
}

function changedCases(pairs: readonly Pair[]): Comparison['changed'] {
  const count = (runs: readonly RunResult[]) => ({ passed: passes(runs), ran: ran(runs).length })
  const list = pairs
    .map((pair) => ({ difference: passRate(pair.after) - passRate(pair.before), of: { caseId: pair.caseId, before: count(pair.before), after: count(pair.after) } }))
    .filter(({ difference }) => Math.abs(difference) >= SAME)
    // `sort` keeps the order by id where the change is the same
    .sort((a, b) => (Math.abs(Math.abs(b.difference) - Math.abs(a.difference)) < SAME ? 0 : Math.abs(b.difference) - Math.abs(a.difference)))
  return { worse: list.filter(({ difference }) => difference < 0).map(({ of }) => of), better: list.filter(({ difference }) => difference > 0).map(({ of }) => of) }
}
