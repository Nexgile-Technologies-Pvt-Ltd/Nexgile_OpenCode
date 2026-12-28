/**
 * What judging is going to cost, before a test runs (QUA-1). What a judgement has cost on average the last time says it best: the length of
 * what the agents write, and how long the model thinks, are in it. Without a last time, a Runtime works it out from the words
 * (`packages/agent-runtime/src/evals/judging-cost.ts`).
 */
import type { AgentPackage, PackageTest } from '../schema/index.ts'
import { judgementsOf, judgeOf, type ModelJudge } from './resolve.ts'

/** A judge that asks a model, and how many answers it gets when each of the tests runs once. */
export interface PlannedJudge {
  judge: ModelJudge
  tests: string[]
}

export function plannedJudges(pkg: AgentPackage, tests: readonly PackageTest[] = Object.values(pkg.tests)): PlannedJudge[] {
  const planned = new Map<string, PlannedJudge>()
  for (const test of tests) {
    for (const { judge: id } of judgementsOf(test, pkg)) {
      const judge = id !== null && Object.hasOwn(pkg.judges, id) ? judgeOf(pkg.judges[id]!) : null
      if (judge?.kind !== 'model') continue
      const one = planned.get(judge.id) ?? { judge, tests: [] }
      one.tests.push(test.id)
      planned.set(judge.id, one)
    }
  }
  return [...planned.values()]
}

/** The roles of the models that judge in these tests. A judge that is a program asks none. */
export const judgingRoles = (pkg: AgentPackage, tests?: readonly PackageTest[]): string[] => [...new Set(plannedJudges(pkg, tests).map(({ judge }) => judge.role))].sort()

/** What one judge is going to cost. `each`: one answer, or null when nobody knows. */
export interface ExpectedJudge {
  judge: string
  title: string
  answers: number
  each: number | null
}

/** The sum in US dollars. Null when the cost of one of them is not known: a sum without it would be too small, and nobody would see it. */
export const expectedCost = (judges: readonly ExpectedJudge[]): number | null =>
  judges.reduce<number | null>((sum, { answers, each }) => (sum === null || each === null ? null : sum + answers * each), 0)

/** With what each judge has cost for one answer the last time, where somebody knows it. */
export const withLast = (judges: readonly ExpectedJudge[], last: Readonly<Record<string, number>>): ExpectedJudge[] =>
  judges.map((one) => (Object.hasOwn(last, one.judge) ? { ...one, each: last[one.judge]! } : one))

/** What one answer has cost with each judge. One that no model has judged says nothing about the next one. */
export function costOfEach(results: ReadonlyArray<{ judge: string | null; asked: number; costUsd: string | null }>): Record<string, number> {
  const asked = results.filter(({ judge, asked, costUsd }) => judge !== null && asked > 0 && costUsd !== null)
  return Object.fromEntries([...Map.groupBy(asked, ({ judge }) => judge!)].map(([judge, some]) => [judge, some.reduce((sum, { costUsd }) => sum + Number(costUsd), 0) / some.length]))
}
