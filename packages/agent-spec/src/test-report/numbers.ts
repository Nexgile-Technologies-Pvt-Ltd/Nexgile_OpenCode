/** What a report comes down to, so that many of them fit in one line: how many tests are right, how good the answers are, what a run costs and how long it takes (QUA-6). */
import type { FairnessVerdict } from '../fairness/compare.ts'
import { fairnessOf } from './groups.ts'
import { judgesOf, type JudgeSum } from './judges.ts'
import { mainPart, type ReportCase, type TestReportFile } from './report.ts'

export interface ReportNumbers {
  /** The tests, and those that passed in every run. A test that never ran did not pass. */
  tests: number
  right: number
  runs: number
  rightRuns: number
  /** US dollars of a run on average, among those with a known price. Null: nobody knows any. */
  costUsd: number | null
  /** The time of the run in the middle. Null: nothing ran. */
  ms: number | null
  judges: JudgeSum[]
  /** What each test says that compares groups of people (SAF-8). */
  fairness: FairnessVerdict[]
}

export interface TestName {
  id: string
  /** Null: the case is locked, and has only a number. */
  title: string | null
}
/** How each test came out. A right one has no title here, so that the outcomes of many reports stay small. */
export interface TestOutcomes {
  right: string[]
  wrong: TestName[]
}

const isRight = ({ runs }: Pick<ReportCase, 'runs'>): boolean => runs.length > 0 && runs.every(({ result }) => result === 'passed')

/** The numbers of the part in which every model was there: the one that decides. */
export const numbersOf = (report: Pick<TestReportFile, 'parts'>): ReportNumbers => runNumbersOf(mainPart(report).cases)

export function runNumbersOf(cases: readonly ReportCase[]): ReportNumbers {
  const runs = cases.flatMap((one) => one.runs)
  const costs = runs.flatMap(({ cost_usd }) => (cost_usd === null ? [] : [Number(cost_usd)]))
  return {
    tests: cases.length,
    right: cases.filter(isRight).length,
    runs: runs.length,
    rightRuns: runs.filter(({ result }) => result === 'passed').length,
    costUsd: costs.length === 0 ? null : costs.reduce((sum, cost) => sum + cost, 0) / costs.length,
    ms: middle(runs.map(({ ms }) => ms)),
    judges: judgesOf(cases),
    fairness: fairnessOf(cases),
  }
}

export function outcomesOf(report: Pick<TestReportFile, 'parts'>): TestOutcomes {
  const { cases } = mainPart(report)
  return { right: cases.filter(isRight).map(({ id }) => id), wrong: cases.filter((one) => !isRight(one)).map(({ id, title }) => ({ id, title })) }
}

export interface OutcomeChanges {
  /** Right before and not any more, and the other way round. */
  fell: TestName[]
  rose: TestName[]
  /** Tests that only one of the two reports has. */
  added: number
  removed: number
}

const isLocked = (id: string): boolean => id.startsWith('#')

/**
 * Which tests began to fail or to pass. A test counts as the same one by its id. `sameTests`: both reports are about the same set of tests.
 * A locked case is only a number, which means another case in another set, so it is compared in the same one alone.
 */
export function changesOf(before: TestOutcomes, after: TestOutcomes, sameTests: boolean): OutcomeChanges {
  const counts = (id: string): boolean => sameTests || !isLocked(id)
  const [right, wrong] = [new Set(before.right), new Map(before.wrong.map(({ id, title }) => [id, title]))]
  const now = new Set([...after.right, ...after.wrong.map(({ id }) => id)])
  return {
    fell: after.wrong.filter(({ id }) => counts(id) && right.has(id)),
    rose: after.right.filter((id) => counts(id) && wrong.has(id)).map((id) => ({ id, title: wrong.get(id) ?? null })),
    added: [...now].filter((id) => counts(id) && !right.has(id) && !wrong.has(id)).length,
    removed: [...right, ...wrong.keys()].filter((id) => counts(id) && !now.has(id)).length,
  }
}

function middle(all: readonly number[]): number | null {
  if (all.length === 0) return null
  const sorted = all.toSorted((a, b) => a - b)
  const half = sorted.length >> 1
  return sorted.length % 2 === 1 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2
}
