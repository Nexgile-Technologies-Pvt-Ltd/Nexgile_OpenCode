/**
 * What judging is going to cost, before a test runs (QUA-1). What a judgement has cost on average the last time says it best: the length of
 * what the agents write, and how long the model thinks, are in it. Without a last time, a Runtime works it out from the words
 * (`packages/agent-runtime/src/evals/judging-cost.ts`).
 */
import { type AgentPackage, type PackageTest, saidInTest } from '../schema/index.ts'
import type { WorkKind } from '../work-kinds/index.ts'
import { JUDGE_ROLE, judgementsOf, judgeOf, type ModelJudge } from './resolve.ts'
import { OF_WORK_SEEN, type SeenOfWork } from './seen.ts'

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

/** A question for a model that stands in the test itself, about the end or about one answer of a conversation. */
const asksItself = (test: PackageTest): boolean => [test.expect, ...saidInTest(test).map(({ answer }) => answer)].some((expected) => (expected?.judge?.length ?? 0) > 0)

/** How many tests cannot run without a model that judges, and the roles that this model has in the settings. */
export function testsThatAsk(pkg: AgentPackage): { tests: number; roles: string[] } {
  const all = Object.values(pkg.tests)
  const byJudge = new Set(plannedJudges(pkg, all).flatMap(({ tests }) => tests))
  const own = all.filter(asksItself)
  return { tests: new Set([...byJudge, ...own.map(({ id }) => id)]).size, roles: [...new Set([...judgingRoles(pkg, all), ...(own.length > 0 ? [JUDGE_ROLE] : [])])].sort() }
}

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

/** What the record of a usual run says for a judge that looks at the work, in characters: a few calls with their results, and a short conversation (EVA-1). */
export const USUAL_LENGTHS: Readonly<Record<SeenOfWork, number>> = { calls: 5_000, searches: 4_000, talk: 1_200, facts: 3_000 }
/** Of real work a judge can also look at a whole conversation, or at one call (EVA-3). What is not here is as for a run. */
export const LENGTHS_OF_WORK: Readonly<Record<WorkKind, Partial<Record<SeenOfWork, number>>>> = { run: {}, answer: {}, talk: { talk: 6_000, calls: 8_000, searches: 6_000 }, call: { calls: 2_000 } }
/** The rest of what a judge reads: how it has to answer, what the agent got, and what it wrote. */
const AROUND = 2_500
/** The instructions of an agent, and what it had read. */
const USUAL_PARTS = { instructions: 2_000, sources: 4_000 }

/** About so many characters a judge reads for one answer, before anybody has asked it. */
export function usualLength({ question, examples, sees }: ModelJudge): number {
  const work = OF_WORK_SEEN.reduce((sum, one) => sum + (sees.includes(one) ? USUAL_LENGTHS[one] : 0), 0)
  const parts = (Object.keys(USUAL_PARTS) as Array<keyof typeof USUAL_PARTS>).reduce((sum, one) => sum + (sees.includes(one) ? USUAL_PARTS[one] : 0), 0)
  return AROUND + question.length + examples.reduce((sum, { answer, because }) => sum + answer.length + (because?.length ?? 0), 0) + work + parts
}

/** About so many characters are one token, in the languages with letters. */
export const CHARACTERS_OF_TOKEN = 4
/** What a judge writes, in tokens: the reason and the result. A model that thinks writes that down before. */
export const TOKENS_SAID = { atOnce: 100, afterThinking: 600 }

/** About what one answer costs at the price of a model, in US dollars for a million tokens (EVA-2). Nobody knows here whether it thinks first, so it is rather too much than too little. */
export const costAtPrice = (judge: ModelJudge, { input, output }: { input: number; output: number }): number =>
  ((Math.ceil(usualLength(judge) / CHARACTERS_OF_TOKEN) * input + TOKENS_SAID.afterThinking * output) / 1_000_000) * judge.judges

/**
 * About what one answer costs with a judge that nobody has asked yet, by what the others have cost and how much each of them reads (EVA-2). Null: none with the same model is known, and
 * a number that nobody can stand behind is worse than none.
 */
export function costLike(judge: ModelJudge, known: ReadonlyArray<{ judge: ModelJudge; each: number }>): number | null {
  const same = known.filter((one) => one.judge.role === judge.role)
  const read = same.reduce((sum, one) => sum + usualLength(one.judge) * one.judge.judges, 0)
  return read === 0 ? null : (same.reduce((sum, { each }) => sum + each, 0) / read) * usualLength(judge) * judge.judges
}
