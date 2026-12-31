/** What came of one test of a decision table over several of its variants: each of them was a case of its own. */
import type { TestInVariant } from '@nexgile/agent-spec/make-tests'
import { sum } from '../models/decimal.ts'
import type { TestResult, VariantResult } from './types.ts'

/** What each failure of this variant begins with. */
const inVariant = ({ title, variant }: Pick<TestInVariant, 'title' | 'variant'>): string => (title === null ? (variant === 'basis' ? 'In the basis: ' : `In "${variant}": `) : `In the variant "${title}": `)

/** The variant for which there is no case, as a run that could not be. */
export const couldNotBe = (test: Pick<TestResult, 'test' | 'title' | 'must'>, message: string): TestResult => ({
  ...test, result: 'could_not_run', failures: [], problem: { code: 'bad_test', message }, step: null, notes: [], changed: [], runId: null, areaId: null, costUsd: '0', ms: 0,
})

/** One result of all of them: it failed when one variant failed, and it passed when all of them did. */
export function ofAllVariants(all: ReadonlyArray<{ in: Pick<TestInVariant, 'variant' | 'title'>; result: TestResult }>): TestResult {
  const wrong = all.find(({ result }) => result.result === 'failed') ?? all.find(({ result }) => result.result === 'could_not_run')
  const { result: shown } = wrong ?? all[0]!
  const away = all.find(({ result }) => result.problem !== null)
  const judges = all.flatMap(({ result }) => result.judges ?? [])
  return {
    test: shown.test, title: shown.title, must: shown.must, result: shown.result, step: shown.step, runId: shown.runId, areaId: shown.areaId,
    failures: all.flatMap(({ in: one, result }) => result.failures.map((failure) => ({ ...failure, message: `${inVariant(one)}${failure.message}` }))),
    problem: away ? { ...away.result.problem!, message: `${inVariant(away.in)}${away.result.problem!.message}` } : null,
    each: all.map(({ in: { variant, title }, result: { result, failures, problem, runId, ms } }): VariantResult => ({ variant, title, result, failures, problem, runId, ms })),
    ...(judges.length > 0 && { judges }),
    // most of them say the same about the test
    notes: [...new Set(all.flatMap(({ result }) => result.notes))],
    changed: all.flatMap(({ result }) => result.changed),
    costUsd: sum(all.map(({ result }) => result.costUsd)),
    ms: all.reduce((ms, { result }) => ms + result.ms, 0),
  }
}
