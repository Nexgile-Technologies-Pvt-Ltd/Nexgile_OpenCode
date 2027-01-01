/** DRF-4: a model with 2,000 numbers, from its file to the drafts in the map, and the same file again. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { DBT, files, modelsWorld, type ModelsWorld } from './models-world.ts'

const NUMBERS = 2_000
let w: ModelsWorld
beforeAll(async () => {
  w = await modelsWorld()
  await w.connect('erp')
}, 120_000)
afterAll(() => w?.close(), 60_000)

const AGGS = ['sum', 'average', 'min', 'max', 'count']
const model = (numbers: number, unit = 1) => {
  const at = DBT.indexOf('      - { name: turnover_sum')
  const measures = Array.from({ length: numbers }, (_, n) => `      - { name: m_${n}, agg: ${AGGS[n % 5]}, expr: "case when total > ${n * unit} then total end" }\n`).join('')
  const metrics = Array.from({ length: numbers }, (_, n) => `  - { name: number_${n}, label: Number ${n} of the shop, description: What number ${n} says., type: simple, type_params: { measure: m_${n} } }\n`).join('')
  return `${DBT.slice(0, at)}${measures}${DBT.slice(at)}${metrics}`
}
const timed = async <T>(what: string, run: () => Promise<T>): Promise<[T, number]> => { const from = performance.now(); const result = await run(); const ms = Math.round(performance.now() - from); console.log(`${what}: ${ms} ms`); return [result, ms] }

test(`${NUMBERS} numbers come in within 10 seconds, and again without a change`, async () => {
  const text = model(NUMBERS - 4)
  console.log(`the file has ${Math.round(text.length / 1024)} KB`)
  const [brought, looking] = await timed('read, find the tables and compare', () => w.look(files(text)))
  expect(brought.drafts.numbers).toHaveLength(NUMBERS)
  const [taken, taking] = await timed('take in', () => w.take(brought))
  expect([taken.numbers.length, taken.undecided]).toEqual([NUMBERS, 0])
  expect(looking + taking).toBeLessThan(10_000)

  const [again, second] = await timed('the same file again', async () => w.take(await w.look(files(text))))
  expect(again.drafted).toMatchObject({ added: 0, updated: 0, proposed: 0 })
  expect(second).toBeLessThan(10_000)
  // one person wrote one of them over, and the newer file changes each tenth
  const [newer, third] = await timed('a newer file', async () => w.take(await w.look(files(text.replace(/total > (\d+)0 /g, 'total > $15 ')))))
  expect(newer.drafted.updated).toBeGreaterThan(NUMBERS / 11)
  expect(third).toBeLessThan(10_000)
}, 120_000)
