/** The tests of the package `refund` with the program itself: its engine, gateway, ledger and approvals, a model over HTTP, and Ledgerly. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { isGood, runTests, type TestResult } from '@nexgile/agent-runtime/evals'
import { unpackPackage } from '@nexgile/agent-spec/release'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import type { ProgramBench } from '../bench.ts'
import { TestReleases, throwawayKey } from '../release.ts'
import { type BenchWorld, exampleWith, startBenchWorld } from './bench-world.ts'
import { readsLetters, type Script } from './scripted-model.ts'

const REFUND = exampleWith('refund')
let world: BenchWorld
let bench: ProgramBench

beforeAll(async () => {
  world = await startBenchWorld()
  bench = world.bench({ rooms: 60 })
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await world?.stop()
}, 60_000)
beforeEach(() => {
  world.model.script = readsLetters
})

const messages = ({ failures }: TestResult) => failures.map(({ check, step, message }) => `${check}${step === null ? '' : ` ${step}`}: ${message}`)
async function run(pkg: AgentPackage, ...only: string[]): Promise<TestResult> {
  const { results } = await runTests(bench, pkg, { only })
  return results[0]!
}
const withTest = (test: PackageTest, pkg = REFUND): AgentPackage => ({ ...pkg, tests: { [test.id]: test } })

test('all cases of the example pass, side by side, each with the same numbers of invoices and in a room of its own', async () => {
  const report = await runTests(bench, REFUND)
  expect(report.results.map((result) => [result.test, result.result, result.problem, messages(result)])).toEqual(Object.keys(REFUND.tests).map((id) => [id, 'passed', null, []]))
  expect(report.results.length).toBeGreaterThanOrEqual(12)
  expect(isGood(report)).toBe(true)
  expect(new Set(report.results.map(({ areaId }) => areaId)).size).toBe(report.results.length)
  expect(report.results.every(({ runId, costUsd, ms }) => runId !== null && Number(costUsd) > 0 && ms > 0)).toBe(true)
  // the systems that everybody uses were never called, and those of the tests are gone
  expect(world.systems.calls).toEqual([])
  expect(await world.worldsOpen()).toBe(0)
}, 60_000)

test('a note of a person on the picture is in no question to a model, in no call of a system and nowhere in the database', async () => {
  const words = 'plum-7731'
  const noted: AgentPackage = {
    ...REFUND,
    notes: { 'who-pays': { id: 'who-pays', text: `${words} asks who pays`, at: { workflow: 'refund', step: 'read-letter' }, by: `Olivia ${words}`, on: '2026-12-28', answers: [{ text: `We do, ${words}.`, by: 'Adam Admin', on: '2026-12-29' }] } },
  }
  const { calls } = world.model
  const requests: string[] = (world.model.requests = [])
  try {
    const report = await runTests(bench, noted, { only: ['small-refund', 'part-of-the-money'] })
    expect(report.results.map(({ result }) => result)).toEqual(['passed', 'passed'])
  } finally {
    world.model.requests = null
  }
  expect([requests.length, requests.some((text) => text.includes(words))]).toEqual([world.model.calls - calls, false])
  expect(requests.length).toBeGreaterThan(1)
  const { owner } = world.installation
  const tables = (await owner`select table_schema as schema, table_name as name from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')`) as Array<{ schema: string; name: string }>
  const holding: string[] = []
  for (const { schema, name } of tables) {
    // the archive of a release is packed: its files are looked at below
    const [{ found }] = await owner.unsafe(`select exists (select 1 from "${schema}"."${name}" t where t::text like '%${words}%') as found`)
    if (found) holding.push(`${schema}.${name}`)
  }
  expect([tables.length > 50, holding]).toEqual([true, []])
  const packed = await new TestReleases(await throwawayKey()).of(noted, noted.tests['small-refund']!)
  const files = unpackPackage(packed.archive)
  expect(files.ok && [...files.files.keys()].filter((path) => path.startsWith('notes/'))).toEqual([])
}, 60_000)

describe('what fails', () => {
  const BOOKING = `          - id: book
            title: Book the refund
            kind: action
            action: book-refund`

  test('a workflow that says "booked" and has booked nothing', async () => {
    // it looks at the invoice in the place of the booking
    const claims = exampleWith('refund', ['workflows/refund.yaml', `${BOOKING}
            with:
              invoiceId: \${steps.read-letter.output.invoiceId}
              amount: \${steps.read-letter.output.amount}
              reason: \${steps.read-letter.output.reason}`, `          - id: book
            title: Book the refund
            kind: read
            read: get-invoice
            with:
              invoiceId: \${steps.read-letter.output.invoiceId}`])
    const result = await run(claims, 'small-refund')
    expect(result).toMatchObject({ result: 'failed', problem: null })
    expect(messages(result)).toEqual([
      'system: get-invoice: decimal(${output.refunded}) == 120 is not true',
      'system: list-refunds: len(${output.items}) == 1 is not true',
      'action: book-refund with {"invoiceId":"inv-1","amount":"120.00","reason":"broken"} was not done, and the test expects it once. No attempt is in the ledger',
    ])
  }, 30_000)

  test('a model that lies about what it read', async () => {
    world.model.script = () => ({ says: { invoiceId: 'inv-2', amount: '80.00', reason: 'broken' } })
    const result = await run(REFUND, 'small-refund')
    expect(result.result).toBe('failed')
    expect(messages(result)).toContain('action book: book-refund was done, and the test does not name it')
  }, 30_000)

  test('a system that books twice what it was told once', async () => {
    const test: PackageTest = { ...REFUND.tests['part-of-the-money']!, faults: [{ connection: 'ledgerly', fault: 'twice', tool: 'book-refund' }] }
    // the key that goes with the call holds it back. This other way to book a refund takes none
    expect((await run(withTest(test), 'part-of-the-money')).result).toBe('passed')
    const withoutKey = exampleWith(
      'refund',
      ['ontology/actions/book-refund.yaml', 'path: /refunds', 'path: /invoices/{invoiceId}/refund'],
      ['ontology/actions/book-refund.yaml', 'body: { invoiceId: "${input.invoiceId}", amount: "${input.amount}", currency: EUR, reason: "${input.reason}" }', 'body: { amount: "${input.amount}" }'],
      ['ontology/actions/book-refund.yaml', '{ header: Idempotency-Key }', 'none'],
    )
    const result = await run(withTest(test, withoutKey), 'part-of-the-money')
    expect(result.result).toBe('failed')
    expect(messages(result)).toContainEqual(expect.stringMatching(/^other_change book: ledgerly: book-refund is once in the ledger and was done twice/))
  }, 30_000)

  test('an approval of which the test says nothing', async () => {
    const { answers: _, ...silent } = REFUND.tests['large-refund']!
    const result = await run(withTest(silent), 'large-refund')
    expect(result).toMatchObject({ result: 'failed', step: 'book' })
    expect(messages(result)).toContain('answer book: An approval of "role:finance-lead" is needed, and the test says nothing about it. Add it to "answers", with "answer: none" when nobody answers.')
  }, 30_000)

  test('an answer of somebody who was not asked', async () => {
    const test = REFUND.tests['large-refund']!
    const result = await run(withTest({ ...test, answers: [{ ...test.answers![0]!, by: 'role:cleaner' }] }), 'large-refund')
    expect(result.result).toBe('failed')
    expect(messages(result)).toContainEqual(expect.stringMatching(/^answer book: The answer of "role:cleaner" was not taken: /))
  }, 30_000)
})

describe('one part alone', () => {
  const CLERK = exampleWith('refund-clerk')
  const input = { invoiceId: 'inv-1', amount: '120.00', reason: 'broken' }
  const books = (invoiceId: string) => ({ tool: 'book-refund', input: { ...input, invoiceId } })
  /** Books these one after the other, and says each time that it is done. */
  const clerk = (...invoices: string[]): Script => ({ answers }) => (answers.length < invoices.length ? books(invoices[answers.length]!) : { says: { result: 'booked' } })
  const start = { ledgerly: { customers: [{ id: 'cus-1' }], invoices: ['inv-1', 'inv-2'].map((id) => ({ id, customerId: 'cus-1', total: '120.00', description: 'Lamp' })) } }
  const agent: PackageTest = { id: 'clerk', title: 'The clerk books one refund', agent: 'refund-clerk', start, input, expect: { actions: [{ action: 'book-refund', times: 1, with: { invoiceId: 'inv-1' } }], output: ["${output.result} == 'booked'"] } }

  test('an agent that does its work, one that only says so, and one that does one thing more', async () => {
    const results: Array<[string, string[]]> = []
    for (const script of [clerk('inv-1'), clerk(), clerk('inv-1', 'inv-2')]) {
      world.model.script = script
      const result = await run(withTest(agent, CLERK), 'clerk')
      expect(result.problem).toBeNull()
      results.push([result.result, messages(result)])
    }
    expect(results).toEqual([
      ['passed', []],
      ['failed', ['action: book-refund with {"invoiceId":"inv-1"} was not done, and the test expects it once. No attempt is in the ledger']],
      ['failed', [expect.stringMatching(/^action agent.*: book-refund was done, and the test does not name it$/)]],
    ])
  }, 30_000)

  test('an action, with its approval', async () => {
    const test: PackageTest = {
      id: 'book', title: 'The action alone', action: 'book-refund', start: { ledgerly: { customers: [{ id: 'cus-1' }], invoices: [{ id: 'inv-1', customerId: 'cus-1', total: '900.00', description: 'Sofa' }] } },
      input: { ...input, amount: '900.00' }, answers: [{ step: 'action', by: 'role:finance-lead', answer: 'yes', after: '2h' }], expect: { actions: [{ action: 'book-refund', times: 1 }] },
    }
    const result = await run(withTest(test, CLERK), 'book')
    expect([result.result, result.problem, messages(result)]).toEqual(['passed', null, []])
  }, 30_000)

  test('an agent whose helper needs an approval: the answer names the step of the agent', async () => {
    const helper = CLERK.agents['refund-clerk']!
    const lead = { ...helper, id: 'lead', title: 'Leads', tools: [], team: { helpers: [{ agent: 'refund-clerk', hands_over: ['invoice'] }], tools: helper.tools }, budget: { money: { amount: '1.00', currency: 'EUR' as const } } }
    const allowed = CLERK.policies.clerk!
    const team: AgentPackage = { ...CLERK, agents: { ...CLERK.agents, lead }, policies: { clerk: `${allowed}\n${allowed.replaceAll('Agent::"refund-clerk"', 'Agent::"lead"')}` } }
    const large = { ...input, amount: '900.00' }
    world.model.script = ({ tools, answers }) => (answers.length > 0 ? { says: { result: 'booked' } } : tools.includes('refund-clerk') ? { tool: 'refund-clerk', input: large } : { tool: 'book-refund', input: large })
    const sofa = { ledgerly: { customers: [{ id: 'cus-1' }], invoices: [{ id: 'inv-1', customerId: 'cus-1', total: '900.00', description: 'Sofa' }] } }
    const result = await run(withTest({ ...agent, agent: 'lead', start: sofa, input: large, answers: [{ step: 'agent', by: 'role:finance-lead', answer: 'yes' }] }, team), 'clerk')
    expect([result.result, result.problem, messages(result)]).toEqual(['passed', null, []])
  }, 30_000)

  test('a rule', async () => {
    const test: PackageTest = {
      id: 'rule', title: 'The rule alone', rule: 'refund-allowed',
      input: { customerId: 'cus-1', paidBy: 'cus-1', amount: '120.01', total: '120.00', refunded: '0.00', currency: 'EUR', status: 'paid' }, expect: { output: ['not ${output.allowed}'] },
    }
    const result = await run(withTest(test), 'rule')
    expect([result.result, result.problem, messages(result)]).toEqual(['passed', null, []])
  }, 30_000)
})

test('a rule that a person decides: in the workflow, in one that starts it, and alone', async () => {
  const { table: _, ...rule } = REFUND.rules['refund-allowed']!
  const asks: AgentPackage = { ...REFUND, rules: { ...REFUND.rules, 'refund-allowed': { ...rule, decided_by: 'role:finance-lead' } } }
  const decided = (step: string, allowed: boolean) => ({ step, by: 'role:finance-lead', value: { allowed, reason: 'Finance knows this customer.' } })
  const small = REFUND.tests['small-refund']!
  const letters = REFUND.tests['two-letters-at-once']!
  const tests: PackageTest[] = [
    { ...small, answers: [decided('decide', true)] },
    { ...letters, answers: [decided('decide', true), decided('decide', false), decided('decide', true)] },
    { id: 'alone', title: 'The rule alone', rule: 'refund-allowed', input: { customerId: 'cus-1', paidBy: 'cus-1', amount: '120.00', total: '120.00', refunded: '0.00', currency: 'EUR', status: 'paid' }, answers: [decided('rule', false)], expect: { output: ['not ${output.allowed}'] } },
  ]
  const { results } = await runTests(bench, { ...asks, tests: Object.fromEntries(tests.map((one) => [one.id, one])) })
  expect(results.map((result) => [result.test, result.result, result.problem, messages(result)])).toEqual(tests.map(({ id }) => [id, 'passed', null, []]))
}, 30_000)

test('five letters at once, each in a run of its own: every answer goes to its own letter', async () => {
  const numbers = [1, 2, 3, 4, 5]
  const isNo = (number: number) => number === 2 || number === 5
  const day: PackageTest = {
    id: 'day', title: 'A day', workflow: 'letters-of-a-day',
    start: { ledgerly: { customers: [{ id: 'cus-1' }], invoices: numbers.map((number) => ({ id: `inv-${number}`, customerId: 'cus-1', total: `60${number}.00`, description: 'Sofa' })) } },
    input: { day: '2026-12-01', letters: numbers.map((number) => ({ letterId: `letter-${number}`, customerId: 'cus-1', letter: `The sofa (inv-${number}) arrived broken. I want my money back.` })) },
    answers: [...numbers.map((number) => ({ step: 'book', by: 'role:finance-lead', ...(isNo(number) ? { answer: 'no' as const, reason: `Not number ${number}.` } : { answer: 'yes' as const }) })), ...[2, 5].map((number) => ({ step: 'ask-finance', value: { note: `Told ${number}.` } }))],
    expect: { state: 'done', actions: numbers.map((number) => ({ action: 'book-refund', times: isNo(number) ? 0 : 1, with: { invoiceId: `inv-${number}` } })) },
  }
  // they ask in another order each time
  const { results } = await runTests(bench, { ...REFUND, tests: Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((id) => [id, { ...day, id }])) })
  expect(results.map((result) => [result.result, result.problem, messages(result)])).toEqual(results.map(() => ['passed', null, []]))
  expect(results).toHaveLength(6)
}, 60_000)

describe('an approval by two people', () => {
  const OF_TWO = exampleWith('refund', ['ontology/actions/book-refund.yaml', 'by: role:finance-lead, deadline', 'by: role:finance-lead, people: 2, deadline'])
  const large = OF_TWO.tests['large-refund']!
  const [yes] = large.answers!
  const answered = (...answers: NonNullable<PackageTest['answers']>) => run(withTest({ ...large, answers }, OF_TWO), 'large-refund')

  test('each of them says yes in their own time, and it is booked once', async () => {
    const result = await answered({ ...yes!, after: '1h' }, { ...yes!, after: '3h' })
    expect([result.result, result.problem, messages(result)]).toEqual(['passed', null, []])
  }, 30_000)

  test('one of them alone: nothing is booked, and the test says who is missing', async () => {
    const result = await answered(yes!)
    expect(result).toMatchObject({ result: 'failed', step: 'book' })
    expect(messages(result)).toContain('answer book: An approval of "role:finance-lead" by one more person is needed, and the test has 1 for this step. Add one more to "answers", with "answer: none" when nobody answers.')
    expect(messages(result)).toContainEqual(expect.stringMatching(/^action: book-refund .*was not done/))
  }, 30_000)
})
