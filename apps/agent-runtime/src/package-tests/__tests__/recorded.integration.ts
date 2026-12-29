/**
 * Tests that hold what the business systems answered in a real case (QUA-3), with the program itself. The settings know no system at all, as
 * in Studio: everything that the packages ask comes out of the tests.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { runTests, type TestResult } from '@nexgile/agent-runtime/evals'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage, PackageTest, Recorded } from '@nexgile/agent-spec/schema'
import { withFeatures } from '../../__tests__/test-program.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, exampleWith, startBenchWorld } from './bench-world.ts'
import { returnsPackage } from './returns.ts'
import { readsLetters } from './scripted-model.ts'

const REFUND = exampleWith('refund')
let world: BenchWorld
let bench: ProgramBench

beforeAll(async () => {
  world = await startBenchWorld()
  bench = world.bench({ rooms: 40 }, world.settings((text) => withFeatures('connections', 'questions')(text).replace(/ {4}connections:\n {6}ledgerly:\n(?: {8}.*\n)+/, '')))
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await world?.stop()
}, 60_000)
beforeEach(() => {
  world.model.script = readsLetters
})

async function run(test: PackageTest, pkg: AgentPackage = REFUND): Promise<TestResult> {
  const { results } = await runTests(bench, { ...pkg, tests: { [test.id]: test } })
  expect([world.systems.calls, await world.worldsOpen()]).toEqual([[], 0])
  return results[0]!
}
const says = ({ result, problem, failures }: TestResult) => [result, problem && `${problem.code}: ${problem.message}`, failures.map(({ check, step, message }) => `${check}${step === null ? '' : ` ${step}`}: ${message}`)]

/** What Ledgerly said about a lamp that arrived broken. */
const list = (total: string): Recorded => ({ read: 'list-invoices', with: { customerId: 'cus-1' }, gave: { items: [{ id: 'inv-1', total, currency: 'EUR', status: 'paid', description: 'Lamp' }] } })
const invoice = (total: string, refunded = '0.00', more: Partial<Recorded> = {}, status = 'paid'): Recorded => ({ read: 'get-invoice', with: { invoiceId: 'inv-1' }, gave: { id: 'inv-1', customerId: 'cus-1', total, currency: 'EUR', status, refunded }, ...more })
const booked = (amount: string): Recorded => ({ action: 'book-refund', with: { invoiceId: 'inv-1', amount, reason: 'broken' }, gave: { id: 'ref-7' } })
const lamp = (total: string, recorded: Recorded[], expected: PackageTest['expect'], more: Partial<PackageTest> = {}): PackageTest => ({
  id: 'real-case', title: 'A lamp that arrived broken', workflow: 'refund', input: { letterId: 'letter-1', customerId: 'cus-1', letter: 'The lamp arrived broken (invoice inv-1). I want my money back.' }, recorded, expect: expected, ...more,
})
const YES = [{ step: 'book', by: 'role:finance-lead', answer: 'yes', after: '3h' }] satisfies PackageTest['answers']
const large = [list('900.00'), invoice('900.00'), booked('900.00'), invoice('900.00', '900.00')]
const BOOKED = { result: 'booked', actions: [{ action: 'book-refund', times: 1, with: { amount: '900.00' } }] } satisfies PackageTest['expect']

describe('the case runs again without its systems', () => {
  test('to the same end, and what the test itself reads at the end stands in it too', async () => {
    const result = await run(lamp('120.00', [list('120.00'), invoice('120.00'), booked('120.00'), invoice('120.00', '120.00')], {
      result: 'booked', actions: [{ action: 'book-refund', times: 1, with: { invoiceId: 'inv-1', amount: '120.00' } }], output: ["${output.refundId} == 'ref-7'"],
      systems: [{ read: 'get-invoice', with: { invoiceId: 'inv-1' }, expect: 'decimal(${output.refunded}) == 120' }],
    }))
    expect([says(result), result.notes, result.changed]).toEqual([['passed', null, []], [], []])
  }, 60_000)

  test('with the approval of a person hours later, and fails with a release that says nothing of it', async () => {
    expect(says(await run(lamp('900.00', large, BOOKED, { answers: YES })))).toEqual(['passed', null, []])
    const alone = exampleWith('refund', ['ontology/actions/book-refund.yaml', '"${input.amount} > 500"', '"${input.amount} > 5000"'])
    expect(says(await run(lamp('900.00', large, BOOKED, { answers: YES }), alone))).toEqual(['failed', null, ['answer: The test has an answer of "role:finance-lead" for the step "book", and nobody was asked there.']])
  }, 60_000)

  test('and an invoice that somebody cancelled while the person thought is not paid back', async () => {
    const recorded = [list('900.00'), invoice('900.00'), invoice('900.00', '0.00', { after: '2h' }, 'cancelled')]
    // the run sees that the invoice is another one now, goes back and decides anew
    const result = await run(lamp('900.00', recorded, { result: 'refused', actions: [{ action: 'book-refund', times: 0 }] }, { answers: YES }))
    expect([says(result), result.notes]).toEqual([['passed', null, []], []])
  }, 60_000)

  test('and a system that said no says it again', async () => {
    const recorded: Recorded[] = [list('120.00'), invoice('120.00'), { ...booked('120.00'), gave: undefined, refused: { code: 'locked', message: 'The books of this month are closed.' } } as Recorded]
    const answers = [{ step: 'ask-finance', by: 'role:finance-lead', value: { note: 'Next month.' } }] satisfies PackageTest['answers']
    // the system refused it, and that is no action that was done
    expect(says(await run(lamp('120.00', recorded, { result: 'not-booked', actions: [{ action: 'book-refund', times: 0 }] }, { answers })))).toEqual(['passed', null, []])
  }, 60_000)

  test('with the account of a person, whom no system knows here', async () => {
    const theirs = exampleWith('refund', ['connections.yaml', 'access: itself', 'access: person'], ['policies/refund.cedar', '// The workflow looks', 'permit (principal in Role::"clerk", action, resource);\n// The workflow looks'])
    const recorded = [list('120.00'), invoice('120.00'), booked('120.00')]
    const paidBack = { result: 'booked', actions: [{ action: 'book-refund', times: 1 }] } satisfies PackageTest['expect']
    expect(says(await run(lamp('120.00', recorded, paidBack, { person: { account: 'mia.member@acme.test', roles: ['role:clerk'] } }), theirs))).toEqual(['passed', null, []])
    // what the package needs of a person, it needs here too
    world.model.script = () => ({ says: { invoiceId: 'inv-1', amount: '120.00', reason: 'broken' } })
    const nobody = await run(lamp('120.00', recorded, paidBack), theirs)
    expect(says(nobody)[2]).toContainEqual(expect.stringContaining('nobody is named'))
  }, 60_000)

  test('through another kind of system, whose worker is not there either', async () => {
    const case7: PackageTest = {
      id: 'real-case', title: 'Half', workflow: 'returns', input: { invoice: 'inv-1', share: 50 },
      recorded: [{ read: 'get-invoice', gave: { total: '100.00', refunded: '0.00' } }, { function: 'shareOf', with: { percent: 50 }, gave: { amount: '50.00' } }, { action: 'book-refund', gave: { refund: 'r-1' } }],
      expect: { result: 'booked', output: ['decimal(${output.amount}) == 50'], actions: [{ action: 'book-refund', times: 1, with: { invoice: 'inv-1', amount: '50.00' } }] },
    }
    expect(says(await run(case7, returnsPackage()))).toEqual(['passed', null, []])
    const { recorded: [read, , book], ...rest } = case7 as PackageTest & { recorded: [Recorded, Recorded, Recorded] }
    const result = await run({ ...rest, recorded: [read, book] }, returnsPackage())
    expect(result.result).toBe('failed')
    expect(result.failures.map(({ message }) => message).join('\n')).toMatch(/: The function "shareOf" was asked with \{"total":"100.00","percent":50\}, and no answer/)
  }, 60_000)
})

describe('a question in plain language, whose tables are not there either', () => {
  const read = readPackage(exampleFiles('figures'))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  const FIGURES = read.package.model
  const query = (extra = '') => `select sum(net_amount${extra}) as turnover from order`
  const gave = { columns: [{ title: 'Turnover', kind: 'number', unit: 'EUR', how: 'sum' }], rows: [['1200.00']], facts: ['Turnover is 1,200.00 EUR.'] }
  const asked = (more: Partial<PackageTest> = {}): PackageTest => ({ id: 'real-question', title: 'How much we sold', at: '2027-06-01T09:00:00Z', agent: 'figures', person: { account: 'mia', roles: ['role:finance-lead'] }, input: {}, talk: ['How much did we sell?'], recorded: [{ read: 'ask-figures', with: { query: query() }, gave }], expect: { state: 'done', actions: [] }, ...more })
  const heard: string[] = []
  beforeEach(() => {
    heard.length = 0
    world.model.script = ({ answers }) => {
      heard.push(...answers.slice(heard.length))
      if (answers.length < 2) return { tool: 'ask-figures', input: { query: query(answers.length === 0 ? '_typo' : '') } }
      // without an answer of the tables the Runtime takes no figure from an agent
      return { says: answers.at(-1)!.includes('may see no row') ? 'You may see no order, so I cannot say it.' : 'We sold 1,200.00 EUR.' }
    }
  })
  test('is held against the map as always, and then answered from the test', async () => {
    expect(says(await run(asked(), FIGURES))).toEqual(['passed', null, []])
    expect(heard).toEqual([expect.stringMatching(/bad_query.*net_amount_typo/), expect.stringContaining('Turnover is 1,200.00 EUR.')])
  }, 60_000)
  test('is refused to a person for whose role the map says no rows', async () => {
    expect(says(await run(asked({ person: { account: 'mia', roles: ['role:care'] } }), FIGURES))).toEqual(['passed', null, []])
    expect(heard.join()).toContain('The person who asks may see no row of "order".')
    expect(heard.join()).not.toContain('1,200.00')
  }, 60_000)
})

describe('a release that does something else', () => {
  test('hears of nothing that nobody recorded, and the result names it', async () => {
    const result = await run(lamp('120.00', [list('120.00')], { result: 'booked' }))
    expect(result.result).toBe('failed')
    // where a person reads why it failed, and not beside it
    expect([result.failures.map(({ message }) => message).join('\n'), result.notes]).toEqual([expect.stringContaining('The read "get-invoice" was asked with {"invoiceId":"inv-1"}, and no answer to it is recorded. Add it to "recorded", or leave out what does not matter in "with" of an answer that is there.'), []])
  }, 60_000)

  test('and pays back another amount is found by it', async () => {
    world.model.script = (asked) => (asked.answers.length === 0 ? readsLetters(asked) : { says: { invoiceId: 'inv-1', amount: '12.00', reason: 'broken' } })
    const result = await run(lamp('120.00', [list('120.00'), invoice('120.00'), booked('120.00')], { result: 'booked', actions: [{ action: 'book-refund', times: 1, with: { amount: '120.00' } }] }))
    expect(result.result).toBe('failed')
    expect(says(result)[2]).toContainEqual(expect.stringContaining('book-refund'))
  }, 60_000)

  test('runs beside other tests of the package, also one action alone', async () => {
    const tests = Array.from({ length: 12 }, (_, index): PackageTest => ({ ...lamp('900.00', large, BOOKED, { answers: YES }), id: `real-case-${index}` }))
    const alone: PackageTest = { id: 'alone', title: 'The action alone', action: 'book-refund', input: { invoiceId: 'inv-1', amount: '20.00', reason: 'late' }, recorded: [invoice('120.00')], expect: { state: 'done', actions: [{ action: 'book-refund', times: 1 }] } }
    const report = await runTests(bench, { ...REFUND, tests: Object.fromEntries([...tests, alone].map((one) => [one.id, one])) })
    expect(report.results.map(({ test, result, notes }) => [test, result, notes.length])).toEqual([...tests.map(({ id }) => [id, 'passed', 0]), ['alone', 'passed', 1]])
  }, 60_000)
})
