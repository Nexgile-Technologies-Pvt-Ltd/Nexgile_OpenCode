/**
 * The tests of the package `parcels` (OPN-3): each has an agent of another company of its own, so that what one test orders is seen in no other.
 * Then the same with what that agent answered in a real case, where nobody is there to ask.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { runTests, type TestResult } from '@nexgile/agent-runtime/evals'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { FREIGHT_HOST, FREIGHT_KEY_HEADER, FREIGHT_KEYS, type FakeApps, startFakeApps } from '../../../../../infra/dev/fake-apps.ts'
import { dayAhead } from '../../../../../infra/dev/fake-apps/a2a/shipments.ts'
import { asksFreight, parcelsFiles } from '../../__tests__/parcels-world.ts'
import { withFeatures } from '../../__tests__/test-program.ts'
import type { ProgramBench } from '../bench.ts'
import { TestClock } from '../clock.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'

const DAY = dayAhead(new Date(), 9)
let world: BenchWorld
let apps: FakeApps
let bench: ProgramBench
let pkg: AgentPackage

beforeAll(async () => {
  ;[world, apps] = await Promise.all([startBenchWorld(), startFakeApps({ port: 0 })])
  world.installation.env.FREIGHT_KEY = Object.keys(FREIGHT_KEYS)[0]!
  const read = readPackage(parcelsFiles())
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  pkg = read.package.model
  bench = world.bench({ rooms: 40 }, world.settings((text) => withFeatures('a2a', 'files')(text).replace(/ {4}connections:\n {6}ledgerly:\n(?: {8}.*\n)+/, `    connections:
      freight:
        kind: a2a
        settings: { url: "${apps.at(FREIGHT_HOST)}/.well-known/agent-card.json", sign_in: { header: ${FREIGHT_KEY_HEADER} }, skills: { find-shipment: reads, change-delivery-day: changes } }
        secret: { env: FREIGHT_KEY }
        test: { worlds: "${apps.url}/_dev/worlds", system: a2a, leaveOut: [agent.tasks, agent.orders] }
`)))
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await Promise.all([world?.stop(), apps?.stop()])
}, 60_000)
beforeEach(() => {
  world.model.script = asksFreight('88213')
})

/** What the agent over there begins with: its card names the sign-in that the settings have. */
const start = (more: JsonObject = {}): PackageTest['start'] => ({ freight: { card: { sign_in: 'key' }, ...more } })
const YES = [{ step: 'order', by: 'role:shipping-lead', answer: 'yes', after: '3h' }] satisfies PackageTest['answers']
const moves = (id: string, number: string, day: string, expected: PackageTest['expect'], more: Partial<PackageTest> = {}): PackageTest => ({ id, title: id, workflow: 'move', input: { questionId: 'Q-1', number, day }, start: start(), answers: YES, expect: expected, ...more }) as PackageTest
async function run(...tests: PackageTest[]): Promise<TestResult[]> {
  return (await runTests(bench, { ...pkg, tests: Object.fromEntries(tests.map((one) => [one.id, one])) })).results
}
const says = ({ result, problem, failures }: TestResult) => [result, problem && `${problem.code}: ${problem.message}`, failures.map(({ check, step, message }) => `${check}${step === null ? '' : ` ${step}`}: ${message}`)]

describe('each test has an agent of the freight company of its own', () => {
  test('the test of the package passes, and nothing was asked of the agent that everybody uses', async () => {
    expect((await run({ ...pkg.tests.found!, start: start() })).map(says)).toEqual([['passed', null, []]])
    expect((apps.state('a2a') as { agent: { tasks: unknown[] } }).agent.tasks).toEqual([])
  })

  test('side by side: each order moves the shipment of its own world', async () => {
    const done = Array.from({ length: 6 }, (_, n) => moves(`moves-${n}`, '88213', dayAhead(new Date(), 9 + n), { result: 'moved', actions: [{ action: 'move-delivery', times: 1, with: { number: '88213' } }] }))
    expect((await run(...done)).map(says)).toEqual(done.map(() => ['passed', null, []]))
  })

  test('a shipment that has arrived is not moved, and the test that says so passes', async () => {
    const [one] = await run(moves('arrived', '88214', DAY, { result: 'moved' }))
    expect([one!.result, JSON.stringify(says(one!))]).toEqual(['failed', expect.stringContaining('delivered')])
  })

  test('it asks something back about an order: the test says what the person answers', async () => {
    const asks = start({ next: [{ way: 'asks', contains: 'Please deliver' }] })
    const [answered, nobody] = await run(
      moves('answered', '88213', DAY, { result: 'moved', actions: [{ action: 'move-delivery', times: 1 }] }, { start: asks, answers: [...YES, { step: 'order', value: { answer: 'Austria' }, after: '2h' }] }),
      moves('nobody', '88213', DAY, { result: 'moved' }, { start: asks, answers: [...YES, { step: 'order', answer: 'none' }] }),
    )
    expect(says(answered!)).toEqual(['passed', null, []])
    expect([nobody!.result, JSON.stringify(says(nobody!))]).toEqual(['failed', expect.stringContaining('nobody answered in time')])
  })

  test('a week in which nobody answers it goes by in a few steps, and not in one for each hour', async () => {
    const steps = spyOn(TestClock.prototype, 'goOnTo')
    try {
      const [nobody] = await run(moves('nobody', '88213', DAY, { result: 'moved' }, { start: start({ next: [{ way: 'asks', contains: 'Please deliver' }] }), answers: [...YES, { step: 'order', answer: 'none' }] }))
      expect(JSON.stringify(says(nobody!))).toContain('nobody answered in time')
      const [first, last] = [steps.mock.calls[0]![0], steps.mock.calls.at(-1)![0]]
      expect([last.getTime() - first.getTime() > 6 * 24 * 3_600_000, steps.mock.calls.length < 30]).toEqual([true, true])
    } finally {
      steps.mockRestore()
    }
  })

  test('whatever goes wrong over there on purpose, the order is given once', async () => {
    const faults = [['slow', 1], ['lost_answer', 1], ['twice', 3], ['error_500', 3], ['limit_429', 2]] as const
    const tests = faults.map(([fault, times]) => moves(fault.replace('_', '-'), '88213', DAY, { result: 'moved', actions: [{ action: 'move-delivery', times: 1 }] }, { faults: [{ connection: 'freight', fault, times }] }))
    expect((await run(...tests)).map((one) => [one.test, ...says(one)])).toEqual(tests.map(({ id }) => [id, 'passed', null, []]))
    // a card that is none: nothing is ordered, and the run says why
    const [wrong] = await run(moves('wrong-shape', '88213', DAY, { result: 'moved' }, { faults: [{ connection: 'freight', fault: 'wrong_shape' }] }))
    expect(says(wrong!)).toEqual(['failed', null, [expect.stringContaining('This is no card of an agent')]])
  })
})

describe('a real case, with what the other agent answered in it', () => {
  test('runs again to the same end, and nobody over there hears of it', async () => {
    const seen = { number: '88213', status: 'on the way', place: 'Linz', day: DAY }
    const recorded = [
      { read: 'get-shipment', with: { number: '88213' }, gave: seen },
      { read: 'ask-freight', gave: { text: 'Shipment 88213 is in Linz.', ...seen, files: [] } },
      { action: 'move-delivery', with: { number: '88213', day: DAY }, gave: { text: 'Moved.', day: DAY } },
    ] as unknown as PackageTest['recorded']
    const { start: _, ...found } = pkg.tests.found!
    const { start: __, ...moved } = moves('moved', '88213', DAY, { result: 'moved', actions: [{ action: 'move-delivery', times: 1, with: { day: DAY } }] })
    expect((await run({ ...found, recorded } as PackageTest, { ...moved, recorded } as PackageTest)).map(says)).toEqual([['passed', null, []], ['passed', null, []]])
    expect((apps.state('a2a') as { agent: { tasks: unknown[] } }).agent.tasks).toEqual([])
  })
})
