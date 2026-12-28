/** Many cases, side by side, each of them so often. */
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import type { CaseRuns } from '@nexgile/agent-spec/compare'
import { runTest, type RunTestOptions } from './run-test.ts'
import type { Bench, TestResult } from './types.ts'

export interface RunTestsOptions extends RunTestOptions {
  /** The ids of the tests; all of the package without it. */
  only?: readonly string[]
  /** How often each case runs. A model answers differently each time, so 3 and more say something. 1 without it. */
  runs?: number
  /** How many at the same time. 20 without it. */
  atOnce?: number
  onResult?(result: TestResult): void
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

export async function runTests(bench: Bench, pkg: AgentPackage, { only, runs = 1, atOnce = 20, onResult, ...options }: RunTestsOptions = {}): Promise<TestReport> {
  const unknown = (only ?? []).filter((id) => !Object.hasOwn(pkg.tests, id))
  if (unknown.length > 0) throw new RangeError(`The package has no test ${unknown.map((id) => JSON.stringify(id)).join(', ')}`)
  const tests = Object.values(pkg.tests).filter(({ id }) => only === undefined || only.includes(id))
  // those that say what time it is come last and in the order of their times, since a clock never goes back
  const work = tests
    .flatMap((test) => Array.from({ length: runs }, () => test))
    .map((test, index) => ({ test, index, at: test.at === undefined ? -Infinity : Date.parse(test.at) }))
    .sort((a, b) => (a.at === b.at ? a.index - b.index : a.at - b.at))
  const results: TestResult[] = Array.from({ length: work.length })
  const turns = new Turns()
  const hasOwnSystems = bench.hasOwnSystems(pkg)
  let next = 0
  const worker = async (): Promise<void> => {
    for (let turn = next++; turn < work.length; turn = next++) {
      const { test, index } = work[turn]!
      const done = () => {
        options.signal?.throwIfAborted()
        return runTest(bench, pkg, test, options)
      }
      // a system that all cases share would show one case what another one did
      results[index] = await (hasOwnSystems || test.recorded ? done() : turns.take(done))
      onResult?.(results[index]!)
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
