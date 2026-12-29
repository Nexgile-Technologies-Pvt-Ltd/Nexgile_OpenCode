/**
 * People who were asked in vain (QUA-3, STU-10): a test stands still where the real run did, and passes only when it says that nobody answers there. The
 * test that is made of a try in Studio says it, and so does the one that is made of a real case.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { processMeaningFinder } from '@nexgile/agent-runtime/content-checks'
import { runTests, type TestResult } from '@nexgile/agent-runtime/evals'
import { type OpenPackage, readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import { IN_VAIN_FILES } from './in-vain.ts'
import { madeTest, realCase } from './real-cases.ts'
import { realTry, testOfTry } from './real-tries.ts'

const meanings = processMeaningFinder()
let world: BenchWorld
let bench: ProgramBench
beforeAll(async () => {
  world = await startBenchWorld()
  bench = world.bench({ rooms: 20 })
}, 60_000)
afterAll(async () => void (await Promise.all([bench?.close().then(() => world.stop()), meanings.close()])), 60_000)

const says = ({ result, problem, failures, notes }: TestResult) => ({ result, problem, failures: failures.map(({ message }) => message), notes })
const PASSED: ReturnType<typeof says> = { result: 'passed', problem: null, failures: [], notes: [] }
function opened(): OpenPackage<AgentPackage> {
  const read = readPackage(new Map(Object.entries(IN_VAIN_FILES).map(([path, text]) => [path, new TextEncoder().encode(text)])))
  if (!read.ok) throw new Error(read.problems.map(({ message }) => message).join('\n'))
  return read.package
}
type Answer = NonNullable<PackageTest['answers']>[number]
const fine = (step: string, value: 'yes' | 'no', after?: string): Answer => ({ step, by: 'role:clerk', value: { fine: value }, ...(after && { after }) })
/** What stands beside each other in the workflow is asked in any order. */
const byStep = (answers: readonly Answer[] = []) => answers.toSorted((a, b) => a.step.localeCompare(b.step))
const none = (step: string): Answer => ({ step, by: 'role:clerk', answer: 'none' })

describe('the test of a try and that of a real case say who was asked in vain', () => {
  const CASES: Array<[string, string, Answer[], PackageTest['expect']]> = [
    ['both answer', 'two-beside', [fine('left', 'yes'), fine('right', 'yes', '1h')], { result: 'both-fine', state: 'done' }],
    ['the time for one is over', 'two-beside', [none('left'), fine('right', 'yes', '1h')], { state: 'failed' }],
    ['the time of the run is over before that of the question', 'two-beside', [fine('left', 'yes', '1h'), none('right')], { state: 'overdue' }],
    ['the time of an inner run is over, and the outer one goes on', 'around', [none('one'), { step: 'last', by: 'role:clerk', value: { fine: 'Go on' }, after: '2h' }], { result: 'went-on', state: 'done' }],
  ]
  test.each(CASES)('%s', async (title, workflow, answers, expected) => {
    const pkg = opened()
    const one: PackageTest = { id: 'real', title, workflow, input: { order: 'A-48213' }, answers, expect: expected }
    const { seen, result } = await realTry(bench, pkg, one)
    expect(says(result)).toEqual(PASSED)
    const { test: made } = testOfTry(pkg, seen, one)
    expect(byStep(made.answers)).toEqual(byStep(answers.map(({ after: _, ...answer }) => answer)))
    const { results } = await runTests(bench, { ...pkg.model, tests: { [made.id]: made } })
    expect(says(results[0]!)).toEqual(PASSED)

    const real = await realCase(bench, pkg.model, one)
    const { file } = await madeTest(pkg.model, real.seen, meanings)
    expect(byStep(file.test.answers)).toEqual(byStep(answers))
    const again = await runTests(bench, { ...pkg.model, tests: { [file.test.id]: file.test } })
    expect(says(again.results[0]!)).toEqual(PASSED)
  }, 60_000)
})
