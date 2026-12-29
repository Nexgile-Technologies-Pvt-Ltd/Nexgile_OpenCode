/** The events of a test (docs/agents/tests.md#events): each comes to one step that waits, at its time, and the time between passes at once. */
import { describe, expect, test } from 'bun:test'
import type { PackageTest } from '@nexgile/agent-spec/schema'
import { flow } from '../../interpreter/__tests__/made-up.ts'
import { runTest, type TestResult } from '../index.ts'
import { MemoryBench } from './memory-bench.ts'

const WAIT = '{ id: came, title: It came, kind: wait, event: parcel-came, key: "${item}", deadline: 3d, output: { type: object, properties: { weight: { type: integer } }, required: [weight] } }'
const PARCELS = flow(`- { id: parcels, title: Each parcel, kind: each, items: "\${input.list}", at_once: 2, max: 9, steps: [${WAIT}], output: { weight: "\${steps.came.output.weight}" } }
- { id: over, title: Done, kind: end, result: all-there }`, 'output: { parcels: "${steps.parcels.output}" }')

type Events = NonNullable<PackageTest['events']>
const parcel = (weight: number, after?: string): Events[number] => ({ step: 'came', brings: { weight }, ...(after && { after }) })
const T0 = Date.parse('2027-01-04T08:00:00Z')
async function run(list: string[], events: Events, expected: PackageTest['expect']): Promise<TestResult & { hours: number }> {
  const bench = new MemoryBench({ model: () => () => 'never asked' })
  const one: PackageTest = { id: 'case', title: 'Parcels', workflow: 'flow', at: '2027-01-04T08:00:00Z', input: { list }, events, expect: expected }
  const result = await runTest(bench, { ...PARCELS, tests: { case: one } }, one, { longestMs: 5_000 })
  return { ...result, hours: bench.rooms[0] ? (bench.rooms[0].workflows.clock.now().getTime() - T0) / 3_600_000 : 0 }
}
const messages = ({ failures }: TestResult) => failures.map(({ step, message }) => `${step === null ? '' : `${step}: `}${message}`)

describe('the events of a test', () => {
  test('come to the items in the order of the list, each so long after its step began to wait', async () => {
    const result = await run(['a', 'b', 'c'], [parcel(1, '5h'), parcel(2, '2h'), parcel(3, '1h')], { result: 'all-there', output: ['len(${output.parcels}) == 3'] })
    expect([result.result, messages(result)]).toEqual(['passed', []])
    // the third item waits from the moment when the second one is done: at 2 + 1 hours, and the first one comes last
    expect(result.hours).toBe(5)
  })

  test('without a time they are there at once', async () => {
    const result = await run(['a', 'b', 'c'], [parcel(1), parcel(2), parcel(3)], { result: 'all-there' })
    expect([result.result, result.hours]).toEqual(['passed', 0])
  })

  test('one that the test does not name does not come, nor does one that takes too long: the step fails at its deadline', async () => {
    const missing = await run(['a', 'b'], [parcel(1)], { result: 'all-there' })
    expect(missing.result).toBe('failed')
    expect(messages(missing).join(' ')).toContain('The event "parcel-came" did not come in time.')
    expect(missing.hours).toBe(72)
    expect((await run(['a', 'b'], [{ step: 'came', after: '4d' }, parcel(2)], { state: 'failed' })).result).toBe('passed')
  })

  test('one for which nothing waits is a failure, however the run ends', async () => {
    const result = await run(['a'], [parcel(1), parcel(2)], { result: 'all-there' })
    expect(messages(result)).toEqual(['The test has an event for the step "came", and the run did not wait there.'])
  })

  test('a test that wants the run to wait lets come first what still comes', async () => {
    const result = await run(['a', 'b', 'c'], [parcel(1, '5h')], { state: 'waiting' })
    expect([result.result, messages(result), result.hours]).toEqual(['passed', [], 5])
  })
})
