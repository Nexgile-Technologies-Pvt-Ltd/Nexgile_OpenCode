/**
 * What `nexgile-agents tests make` writes (EVL-4), run as `nexgile-agents test` runs it (EVL-1): the program installs a release for each case,
 * with its check, its interpreter and its gateway. A package goes out only when all of its tests pass, so each made one has to.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { runTests } from '@nexgile/agent-runtime/evals'
import { makeTests } from '@nexgile/agent-spec/make-tests'
import type { Action, AgentPackage, DataSchema, Rule } from '@nexgile/agent-spec/schema'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, exampleWith, startBenchWorld } from './bench-world.ts'

const REFUND = exampleWith('refund')
const BOOK = REFUND.actions['book-refund']!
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

/** What does not pass of the tests that are made for one rule or one action, and how many there are. */
async function made(pkg: AgentPackage, entry: string): Promise<{ count: number; bad: unknown[] }> {
  const { tests } = (await makeTests(pkg, { only: [entry] }))[0]!
  const { results } = await runTests(bench, { ...pkg, tests: Object.fromEntries(tests.map((one) => [one.id, one])) }, {})
  return { count: results.length, bad: results.filter(({ result }) => result !== 'passed').map(({ title, problem, failures }) => [title, problem?.message ?? failures.map(({ message }) => message)]) }
}

const object = (properties: Record<string, DataSchema>, required = Object.keys(properties)): Rule['input'] => ({ type: 'object', properties, required })
const [text, day, whole, amount, yes] = [{ type: 'string' }, { type: 'string', format: 'date' }, { type: 'integer' }, { type: 'string', format: 'decimal', currency: 'EUR' }, { type: 'boolean' }] as DataSchema[]

const RULES: Array<[name: string, input: Rule['input'], gives: DataSchema, expression: string]> = [
  ['calculates with a day', object({ due: day! }), whole!, 'days_between(${input.due}, today())'],
  ['has a field that may be left out', object({ sum: amount!, most: amount! }, ['sum']), yes!, 'is_missing(${input.most}) or ${input.sum} <= ${input.most}'],
  ['has a field that is there and may be empty', object({ sum: amount!, most: { ...amount!, nullable: true } as DataSchema }), yes!, 'is_missing(${input.most}) or ${input.sum} <= ${input.most}'],
  ['has a list and an object', object({ marks: { type: 'array', items: text!, maxItems: 3 } as DataSchema, shop: object({ country: { ...text!, enum: ['DE', 'AT'] } as DataSchema }) as DataSchema }), yes!, 'len(${input.marks}) > 1 and ${input.shop.country} == "DE"'],
]

test.each(RULES)('a rule that %s', async (_, input, gives, expression) => {
  const { table: _table, ...rest } = REFUND.rules['refund-allowed']!
  const rule: Rule = { ...rest, id: 'made-up', input, output: object({ gives }) as Rule['output'], expressions: { gives: expression } }
  const { count, bad } = await made({ ...REFUND, rules: { ...REFUND.rules, 'made-up': rule } }, 'rule:made-up')
  expect(bad).toEqual([])
  expect(count).toBeGreaterThan(3)
}, 60_000)

test('the table of the example', async () => {
  const { count, bad } = await made(REFUND, 'rule:refund-allowed')
  expect(bad).toEqual([])
  expect(count).toBeGreaterThan(20)
}, 120_000)

const asks = (more: object): Action => ({ ...BOOK, approval: { ...BOOK.approval, ...more } as Action['approval'] })
/** An amount can be 0 and less: only its limit refuses that. */
const anyAmount = (action: Action): Action => ({ ...action, input: { ...action.input, properties: { ...action.input.properties, amount: amount! } } })
const ACTIONS: Array<[name: string, action: Action]> = [
  ['that a person sometimes approves', BOOK],
  ['that two people approve', asks({ people: 2 })],
  ['that a person always approves, with an amount that nothing but the limit holds back', anyAmount(asks({ when: 'always' }))],
  ['of which several can be approved at once', anyAmount(asks({ when: 'always', together: { max_amount: { amount: '100.00', currency: 'EUR' }, reason: 'They are small.' } }))],
]

test.each(ACTIONS)('an action %s', async (_, action) => {
  const { count, bad } = await made({ ...REFUND, actions: { ...REFUND.actions, 'book-refund': action } }, 'action:book-refund')
  expect(bad).toEqual([])
  expect(count).toBeGreaterThan(20)
}, 120_000)
