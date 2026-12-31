/** Many cases, side by side, each of them so often. */
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import type { JudgedRun } from '@nexgile/agent-spec/judges'
import type { CaseRuns } from '@nexgile/agent-spec/compare'
import { alikeOf } from '@nexgile/agent-spec/fairness'
import { systemClock } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import { Comparison } from './alike.ts'
import { type CaseAtEnd, runTest, type RunTestOptions } from './run-test.ts'
import type { Bench, TestResult } from './types.ts'

export interface RunTestsOptions extends RunTestOptions {
  /** The ids of the tests; all of the package without it. */
  only?: readonly string[]
  /** How often each case runs. A model answers differently each time, so 3 and more say something. 1 without it. */
  runs?: number
  /** How many at the same time. 20 without it. */
  atOnce?: number
  /** The ids of cases that whoever writes the package must not know. Another test that takes "all" cases to compare groups of people leaves them out: it would name them. */
  locked?: ReadonlySet<string>
  /** Says which year it is, for the ages of the people that a test makes up. */
  clock?: Pick<Clock, 'now'>
  onResult?(result: TestResult): void
  /** What a judge could look at in the first run of each test in which an agent has worked, for whoever tries a judge on it later. Never of a locked case. */
  onJudged?(test: Pick<PackageTest, 'id' | 'title'>, run: JudgedRun): void
}

export interface TestReport {
  /** `package version` */
  package: string
  runs: number
  results: TestResult[]
  passed: number
  failed: number
  couldNotRun: number
}

/** One run of a case, or one of those that a case needs to compare groups of people. */
interface Work {
  at: number
  test: PackageTest
  run(): Promise<void>
}

export async function runTests(bench: Bench, pkg: AgentPackage, { only, runs = 1, atOnce = 20, locked = new Set(), clock = systemClock, onResult, onJudged, ...options }: RunTestsOptions = {}): Promise<TestReport> {
  const unknown = (only ?? []).filter((id) => !Object.hasOwn(pkg.tests, id))
  if (unknown.length > 0) throw new RangeError(`The package has no test ${unknown.map((id) => JSON.stringify(id)).join(', ')}`)
  const tests = Object.values(pkg.tests).filter(({ id }) => only === undefined || only.includes(id))
  const known = { ...pkg, tests: Object.fromEntries(Object.entries(pkg.tests).filter(([id]) => !locked.has(id))) }
  const results: TestResult[] = Array.from({ length: tests.length * runs })
  const timeOf = ({ at }: PackageTest): number => (at === undefined ? -Infinity : Date.parse(at))
  const work = tests.flatMap((test, place): Work[] => {
    const comparison = alikeOf(test) ? new Comparison(locked.has(test.id) ? pkg : known, test, clock.now()) : null
    const mine: Array<TestResult | undefined> = Array.from({ length: runs })
    // a test that compares groups is over when the last of all its runs is
    const end = () => {
      if (!comparison?.isOver || !mine.every((one) => one !== undefined)) return
      comparison.sayIn(mine)
      for (const one of mine) onResult?.(one)
    }
    const { alike: _, ...expect } = test.expect
    const alone = comparison ? { ...test, expect } : test
    const first = !onJudged || locked.has(test.id) ? options : {
      ...options,
      // what cannot be shown to somebody later is no reason for a test to end in another way
      atEnd: async ({ judged }: CaseAtEnd) => {
        const run = await judged().catch(() => null)
        if (run) onJudged(test, run)
      },
    }
    return [
      ...Array.from({ length: runs }, (_, turn): Work => ({
        at: timeOf(test), test,
        run: async () => {
          const result = await runTest(bench, pkg, alone, turn === 0 ? first : options)
          results[place * runs + turn] = mine[turn] = result
          if (comparison) end()
          else onResult?.(result)
        },
      })),
      ...(comparison?.runs ?? []).map((one): Work => ({ at: timeOf(one.test), test: one.test, run: () => comparison!.run(bench, one, options).then(end) })),
    ]
  })
  // those that say what time it is come last and in the order of their times, since a clock never goes back
  work.sort((a, b) => (a.at === b.at ? 0 : a.at - b.at))
  const turns = new Turns()
  const hasOwnSystems = bench.hasOwnSystems(pkg)
  let next = 0
  const worker = async (): Promise<void> => {
    for (let turn = next++; turn < work.length; turn = next++) {
      const { test, run } = work[turn]!
      const done = () => {
        options.signal?.throwIfAborted()
        return run()
      }
      // a system that all cases share would show one case what another one did
      await (hasOwnSystems || test.recorded ? done() : turns.take(done))
    }
  }
  // whoever stops it waits until every room is closed: what comes next can take away what they stand on
  const ends = await Promise.allSettled(Array.from({ length: Math.min(atOnce, work.length) }, worker))
  for (const end of ends) if (end.status === 'rejected') throw end.reason
  const count = (result: TestResult['result']) => results.filter((one) => one.result === result).length
  return { package: `${pkg.manifest.name} ${pkg.manifest.version}`, runs, results, passed: count('passed'), failed: count('failed'), couldNotRun: count('could_not_run') }
}

/** One after the other. */
export class Turns {
  private last: Promise<unknown> = Promise.resolve()
  take<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.last.then(work)
    this.last = mine.catch(() => {})
    return mine
  }
}

/** The results in the form that `compareVersions` takes (EVL-2). */
export function caseRunsOf({ results }: Pick<TestReport, 'results'>): CaseRuns[] {
  const byTest = Map.groupBy(results, ({ test }: TestResult) => test)
  return [...byTest].map(([caseId, all]) => ({ caseId, runs: all.map(({ result, costUsd, ms }) => ({ result, costUsd, ms })) }))
}

/** Whether these results are good. A case that could not run is not good, and neither is a package without a test. */
export const isGood = ({ results }: Pick<TestReport, 'results'>): boolean => results.length > 0 && results.every(({ result }) => result === 'passed')
