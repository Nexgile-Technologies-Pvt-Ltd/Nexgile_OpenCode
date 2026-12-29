/** Events for which a workflow waits (docs/agents/tests.md#events): a test brings each of them to the step that waits, and the run goes on as when a program had told the Runtime. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { processMeaningFinder } from '@nexgile/agent-runtime/content-checks'
import { runTests, type TestResult } from '@nexgile/agent-runtime/evals'
import { type OpenPackage, readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import { madeTest, realCase } from './real-cases.ts'
import { realTry, testOfTry } from './real-tries.ts'
import { WAITS_FILES } from './waits.ts'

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
  const read = readPackage(new Map(Object.entries(WAITS_FILES).map(([path, text]) => [path, new TextEncoder().encode(text)])))
  if (!read.ok) throw new Error(read.problems.map(({ message }) => message).join('\n'))
  return read.package
}
type Events = NonNullable<PackageTest['events']>
const parcel = (weight: number, after?: string): Events[number] => ({ step: 'came', brings: { weight }, ...(after && { after }) })
const receipt = (after?: string): Events[number] => ({ step: 'receipt', brings: { paper: { name: 'receipt.txt', text: 'Paid in full.' } }, ...(after && { after }) })
const TOLD: Events[number] = { step: 'news' }
const one = (events: Events, expected: PackageTest['expect'], more: Partial<PackageTest> = {}): PackageTest => ({
  id: 'real', title: 'Three parcels', workflow: 'parcels', at: '2027-03-01T08:00:00Z', input: { order: 'A-1', parcels: ['P-1', 'P-2', 'P-3'] },
  answers: [{ step: 'ask', value: { words: 'Yes' }, after: '1h' }], events, expect: expected, ...more,
})
const run = async (test: PackageTest) => says((await runTests(bench, { ...opened().model, tests: { real: test } })).results[0]!)

describe('a test brings the events for which a workflow waits', () => {
  test('to each item in the order of its list, at their time, with a file, and in a workflow that this one starts', async () => {
    const all = one([parcel(1, '1d'), parcel(2), parcel(3, '2h'), receipt('5h'), TOLD], { result: 'all-there', state: 'done', output: ['len(${output.parcels}) == 3', "starts_with(${output.paper}, 'file-')"] })
    const { seen, result } = await realCase(bench, opened().model, all)
    expect(says(result)).toEqual(PASSED)
    const [run] = seen.runs
    expect((run.output as { parcels: unknown }).parcels).toEqual([{ weight: 1 }, { weight: 2 }, { weight: 3 }])
    expect([...seen.files.values()]).toEqual([{ name: 'receipt.txt', text: 'Paid in full.' }])
    // a day for the slowest parcel, an hour for the person, five for the receipt
    expect(run.events.at(-1)!.at.toISOString()).toStartWith('2027-03-02T14:0')
  }, 60_000)

  test('one that does not come ends the wait at its deadline, as in every area', async () => {
    expect(await run(one([parcel(1), parcel(2)], { state: 'failed' }, { answers: undefined }))).toEqual(PASSED)
    // the third one comes after the deadline of three days
    const late = await run(one([parcel(1), parcel(2), parcel(3, '4d')], { state: 'failed' }, { answers: undefined }))
    expect(late).toEqual(PASSED)
  }, 60_000)

  test('a case that waits is over when nothing of it is still to come', async () => {
    expect(await run(one([parcel(1, '1h')], { state: 'waiting' }, { answers: undefined }))).toEqual(PASSED)
    expect(await run(one([parcel(1, '1h'), parcel(2), parcel(3)], { state: 'waiting' }, { answers: undefined }))).toEqual(PASSED)
  }, 60_000)

  test('an event for which nothing waits is a mistake of the test, and so is one that brings something else', async () => {
    const twice = await run(one([parcel(1), parcel(2), parcel(3), parcel(4), receipt(), TOLD], { result: 'all-there' }))
    expect(twice.failures).toEqual(['The test has an event for the step "came", and the run did not wait there.'])
    const wrong = await run(one([{ step: 'came', brings: { weight: 'heavy' } }, parcel(2), parcel(3)], { result: 'all-there' }, { answers: undefined }))
    expect(wrong.problem).toMatchObject({ code: 'bad_test', message: expect.stringContaining('events.0.brings: Here has to be a whole number') as unknown as string })
  }, 60_000)
})

describe('the test of a real case and that of a try bring them again', () => {
  const parcels = one([parcel(1, '1d'), parcel(2), parcel(3, '2h'), receipt('5h'), TOLD], { result: 'all-there', state: 'done' })
  /** Whoever works through the letters answers the second one completely before the first, the third one is never sent, and the fourth has to wait until one of the three is done. */
  const said = (step: 'first' | 'second', words: string, after?: string) => ({ step, value: { words }, ...(after && { after }) })
  const sent = (number: number, after?: string): Events[number] => ({ step: 'sent', brings: { number }, ...(after && { after }) })
  const letters: PackageTest = {
    id: 'real', title: 'Four letters', workflow: 'letters', at: '2027-03-01T08:00:00Z', input: { order: 'A-1', letters: ['L-1', 'L-2', 'L-3', 'L-4'] },
    answers: [said('first', 'red', '5h'), said('first', 'blue'), said('first', 'green', '1h'), said('first', 'white'), said('second', 'blue ink'), said('second', 'green ink'), said('second', 'white ink'), said('second', 'red ink')],
    events: [sent(2, '1h'), { step: 'sent', after: '4d' }, sent(4), sent(1)], expect: { result: 'all-sent', state: 'done' },
  }
  const LETTERS = [{ first: 'red', second: 'red ink', number: 1 }, { first: 'blue', second: 'blue ink', number: 2 }, { first: 'green', second: 'green ink' }, { first: 'white', second: 'white ink', number: 4 }]
  const PARCELS = [{ weight: 1 }, { weight: 2 }, { weight: 3 }]

  test.each([['parcels', parcels, PARCELS], ['letters', letters, LETTERS]] as const)('%s of a real case', async (output, real, expected) => {
    const pkg = opened().model
    const { seen, result } = await realCase(bench, pkg, real)
    expect(says(result)).toEqual(PASSED)
    expect((seen.runs[0].output as Record<string, unknown>)[output]).toEqual(expected)
    const { file, made } = await madeTest(pkg, seen, meanings)
    const again = await realCase(bench, pkg, file.test)
    expect(says(again.result)).toEqual(PASSED)
    expect((again.seen.runs[0].output as Record<string, unknown>)[output]).toEqual(expected)
    expect(again.seen.runs[0].events.at(-1)!.at.getTime() - again.seen.runs[0].startedAt.getTime()).toBeWithin(...lengthOf(seen.runs[0]))
    expect([made.shape.events!.length, made.shape.answers.length]).toEqual([real.events!.length, real.answers!.length])
  }, 60_000)

  test.each([['parcels', parcels, PARCELS, 'each-parcel'], ['letters', letters, LETTERS, 'each-letter']] as const)('%s of a try', async (_, real, expected, list) => {
    const pkg = opened()
    const outputOf = ({ steps }: Awaited<ReturnType<typeof realTry>>['seen']) => steps.find(({ key }) => key === list)!.output
    const { seen, result } = await realTry(bench, pkg, real)
    expect([says(result), outputOf(seen)]).toEqual([PASSED, { value: expected }])
    const { test: made } = testOfTry(pkg, seen, real)
    const again = await realTry(bench, pkg, made)
    expect([says(again.result), outputOf(again.seen)]).toEqual([PASSED, { value: expected }])
    expect(made.answers?.every(({ after }) => after === undefined)).toBe(true)
  }, 60_000)
})
/** The run made again takes as long, up to a minute for each time that it waits. */
const lengthOf = ({ startedAt, events }: { startedAt: Date; events: ReadonlyArray<{ at: Date }> }): [number, number] => {
  const ms = events.at(-1)!.at.getTime() - startedAt.getTime()
  return [ms - 10 * 60_000, ms + 10 * 60_000]
}
