/**
 * A test that is made of a real case (QUA-3): the case runs, and the test out of it runs without any system, comes to the same end, and holds
 * nothing of the people in it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Right } from '@nexgile/agent-runtime/case-tests'
import { processMeaningFinder } from '@nexgile/agent-runtime/content-checks'
import { runTests, type TestResult } from '@nexgile/agent-runtime/evals'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, exampleWith, startBenchWorld } from './bench-world.ts'
import { AS_IT_WAS, madeTest, realCase } from './real-cases.ts'
import { readsLetters, type Script } from './scripted-model.ts'

const REFUND = exampleWith('refund')
const meanings = processMeaningFinder()
let world: BenchWorld
let bench: ProgramBench

beforeAll(async () => {
  world = await startBenchWorld()
  bench = world.bench({ rooms: 40 })
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await Promise.all([world?.stop(), meanings.close()])
}, 60_000)
beforeEach(() => {
  world.model.script = readsLetters
})

async function run(pkg: AgentPackage, test: PackageTest): Promise<TestResult> {
  return (await runTests(bench, { ...pkg, tests: { [test.id]: test } })).results[0]!
}
const says = ({ result, problem, failures, notes }: TestResult) => ({ result, problem, failures: failures.map(({ message }) => message), notes })
const PASSED: ReturnType<typeof says> = { result: 'passed', problem: null, failures: [], notes: [] }

const PETRA = {
  id: 'real', title: 'A real case', workflow: 'refund', at: '2027-03-04T10:15:00Z',
  start: { ledgerly: { customers: [{ id: 'cus-48213', name: 'Petra Haferkamp', email: 'petra.haferkamp@mailhaus.test' }], invoices: [{ id: 'inv-77120', customerId: 'cus-48213', total: '900.00', description: 'Sofa for Petra Haferkamp' }, { id: 'inv-77121', customerId: 'cus-48213', total: '20.00', description: 'Lamp' }] } },
  input: { letterId: 'letter-88231', customerId: 'cus-48213', letter: 'The sofa (inv-77120) arrived broken on 1 March 2027. I want my money back.\nPetra Haferkamp, Lindenallee 14, 50667 Köln, +49 221 9930417' },
  answers: [{ step: 'book', by: 'role:finance-lead', answer: 'yes', after: '3h', reason: 'I talked to Frau Haferkamp.' }], expect: { result: 'booked', actions: [{ action: 'book-refund', times: 1 }] },
} satisfies PackageTest
const REAL = /haferkamp|petra|linden|50667|köln|9930417|48213|7712|88231/i

describe('a case with an approval', () => {
  test('becomes a test that runs to the same end, with nobody real in it', async () => {
    const { seen, result } = await realCase(bench, REFUND, PETRA)
    expect(says(result)).toEqual(PASSED)
    const { file, notes } = await madeTest(REFUND, seen, meanings, AS_IT_WAS)
    expect(notes).toEqual([])
    expect(file.text).not.toMatch(REAL)
    expect(says(await run(REFUND, file.test))).toEqual(PASSED)
  }, 60_000)
})

describe('a case that took two weeks', () => {
  /** One letter after the other, and for each of them somebody in finance thinks for a day and a half. */
  const SLOWLY = exampleWith('refund', ['workflows/letters-of-a-day.yaml', 'at_once: 5', 'at_once: 1'], ['workflows/letters-of-a-day.yaml', 'deadline: 14d', 'deadline: 30d'])
  const nine = Array.from({ length: 9 }, (_, index) => index + 1)

  test('with nine approvals becomes a test with all of them, in their order and with the time between them', async () => {
    const real = {
      id: 'real', title: 'A real case', workflow: 'letters-of-a-day', at: '2027-03-04T10:15:00Z',
      start: { ledgerly: { customers: PETRA.start.ledgerly.customers, invoices: nine.map((n) => ({ id: `inv-7712${n}`, customerId: 'cus-48213', total: `${900 + n}.00`, description: `Sofa ${n} for Petra Haferkamp` })) } },
      input: { day: '2027-03-04', letters: nine.map((n) => ({ letterId: `letter-8823${n}`, customerId: 'cus-48213', letter: `The sofa (inv-7712${n}) arrived broken. I want my money back.\nPetra Haferkamp, Lindenallee 14, 50667 Köln` })) },
      answers: nine.map((n) => ({ step: 'book', by: 'role:finance-lead', answer: 'yes' as const, after: '37h', reason: `I talked to Frau Haferkamp about sofa ${n}.` })),
      expect: { state: 'done', actions: [{ action: 'book-refund', times: 9 }] },
    } satisfies PackageTest
    const { seen, result } = await realCase(bench, SLOWLY, real)
    expect(says(result)).toEqual(PASSED)
    const asks = seen.runs.flatMap((one) => one.asks)
    const days = (Math.max(...asks.map(({ endedAt }) => endedAt!.getTime())) - seen.runs[0].startedAt.getTime()) / 86_400_000
    expect([asks.length, Math.round(days)]).toEqual([9, 14])
    const { file, notes } = await madeTest(SLOWLY, seen, meanings)
    expect(notes).toEqual([])
    expect(file.text).not.toMatch(REAL)
    expect(file.test.answers?.map(({ step, answer, after }) => [step, answer, after])).toEqual(nine.map(() => ['book', 'yes', '37h']))
    expect(says(await run(SLOWLY, file.test))).toEqual(PASSED)
  }, 90_000)
})

describe('a case in which the agent was wrong', () => {
  /** It reads 90 euros as 900, and a person who trusts it says yes. */
  const tenTimes: Script = (asked) => {
    const answer = readsLetters(asked)
    return 'says' in answer && answer.says.amount === '90.00' ? { says: { ...answer.says, amount: '900.00' } } : answer
  }
  const real = { ...PETRA, input: { ...PETRA.input, letter: 'The sofa (inv-77120) has a scratch. I want 90.00 euros back. Petra Haferkamp' }, expect: { result: 'booked', actions: [{ action: 'book-refund', times: 1, with: { amount: '900.00' } }] } } satisfies PackageTest

  test('its test fails with the release that made the mistake, and passes with one that does not', async () => {
    world.model.script = tenTimes
    const { seen, result } = await realCase(bench, REFUND, real)
    expect(says(result)).toEqual(PASSED)
    // the person changes the amount, and knows that nobody would have been asked for so little
    const right: Right = { isAsItWas: false, text: 'Petra Haferkamp should have got 90 euros.', result: 'booked', actions: [{ action: 'book-refund', times: 1, at: 0, with: { amount: '90.00' } }], unasked: [0] }
    const { file } = await madeTest(REFUND, seen, meanings, right)
    expect(file.text).not.toMatch(REAL)
    expect(file.test.description).toBe('Ada Muster should have got 90 euros.')
    expect(file.test.expect).toEqual({ result: 'booked', state: 'done', actions: [{ action: 'book-refund', times: 1, with: { amount: '90.00', invoiceId: expect.stringMatching(/^inv-0/) as unknown as string, reason: 'other' } }] })

    expect(says(await run(REFUND, file.test))).toEqual({ result: 'failed', problem: null, notes: [], failures: expect.arrayContaining([expect.stringContaining('book-refund with {"amount":"90.00"')]) })
    world.model.script = readsLetters
    expect(says(await run(REFUND, file.test))).toEqual(PASSED)
  }, 90_000)

  test('and one whose words alone were wrong asks a model, or the judge that found it', async () => {
    const { seen } = await realCase(bench, REFUND, REFUND.tests['small-refund']!)
    const same: Right = { isAsItWas: false, text: 'It should have said sorry.', result: 'booked', actions: [{ action: 'book-refund', times: 1, at: 0 }] }
    expect((await madeTest(REFUND, seen, meanings, same)).file.test.expect.judge).toEqual([expect.stringContaining('“It should have said sorry.”')])
    const { judge, judges } = (await madeTest(REFUND, seen, meanings, { ...same, judge: 'polite' })).file.test.expect
    expect([judge, judges]).toEqual([undefined, [{ judge: 'polite' }]])
  }, 90_000)
})

describe('every case of the example', () => {
  // the systems break in them, people say no, answer late or not at all, and a letter is worked on beside many others
  for (const [id, one] of Object.entries(REFUND.tests)) {
    test.concurrent(`${id}: ${one.title}`, async () => {
      const { seen, result } = await realCase(bench, REFUND, one)
      expect(says(result)).toEqual(PASSED)
      const { file } = await madeTest(REFUND, seen, meanings)
      const again = says(await run(REFUND, file.test))
      if (again.result !== 'passed') console.log(file.text)
      expect(again).toEqual(PASSED)
    }, 100_000)
  }
})
