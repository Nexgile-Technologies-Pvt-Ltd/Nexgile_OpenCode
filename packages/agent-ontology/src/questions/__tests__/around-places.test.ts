/** What a database is asked when only the lines around some places of each group are needed (#2215). That the answer is right is tried on real servers (`in-the-middle-tests.ts` of agent-runtime). */
import { expect, test } from 'bun:test'
import { type Askable, askableOf, type CheckedQuestion, checkQuestion, withEveryValue } from '@nexgile/agent-spec/asked'
import { type Asking, CHECKED_SQL, writePipeline, writeQuestion, type QuestionTable } from '../index.ts'

const TODAY = '2027-01-02'
const FIELDS = {
  no: { type: 'integer', column: 'no', agents_may: ['show'] }, region: { type: 'string', column: 'region', agents_may: ['show', 'group'] }, amount: { type: 'string', format: 'decimal', unit: 'EUR', column: 'amount', agents_may: ['show', 'add_up'] },
}
const ASKABLE = askableOf({ objects: { order: { title: 'Order', table: 'sales.orders', key: ['no'], fields: FIELDS, questions: { connection: 'c', time_zone: 'UTC', rows: [{ who: 'role:every', all: true }] } } }, links: {}, numbers: {}, examples: {} } as never, ['order'], () => true) as Askable
const TABLE = {
  schema: 'sales', name: 'orders', kind: 'table', key: null, unique: [], uniqueKeys: [], primaryKey: ['no'], references: [], rows: { count: 10, isEstimate: false },
  columns: [{ name: 'no', kind: 'integer', type: 'integer', nullable: false }, { name: 'region', kind: 'text', type: 'text', nullable: true }, { name: 'amount', kind: 'decimal', type: 'numeric(12,2)', nullable: true, scale: 2 }],
}
const TABLES = new Map([['t0', { alias: 't0', fields: ASKABLE.tables[0]!.fields, table: TABLE, clocks: { from: 'UTC', to: 'UTC' }, seen: null } as unknown as QuestionTable]])
const question = ((): CheckedQuestion => {
  const found = checkQuestion('SELECT region, median(amount) AS m, percentile_disc(0.9) WITHIN GROUP (ORDER BY amount) AS nine, sum(amount) AS s FROM order GROUP BY region', ASKABLE, { today: TODAY, limit: 100, overLines: 50_000 })
  if (!found.ok) throw new Error(found.problems[0]!.message)
  return found.toAsk
})()
const sql = (asks: CheckedQuestion, more: Partial<Asking> = {}): string => writeQuestion(CHECKED_SQL.postgresql, asks, TABLES, { today: TODAY, person: { id: 'u', email: null }, ...more } as Asking).parts.map((part) => (typeof part === 'string' ? part : `{${part}}`)).join('')

test('the database finds the places with whole numbers, and puts together what lies between them', () => {
  const text = sql(question)
  // five of ten for the middle, and nine of ten
  expect(text).toContain('not (v."up_to" - v."count" - 1) * 10 > (v."all_of_them" - 1) * 5 and (v."all_of_them" - 1) * 5 < v."up_to" * 10')
  expect(text).toContain('not (v."up_to" - v."count") * 10 >= v."all_of_them" * 9 and v."all_of_them" * 9 <= v."up_to" * 10')
  expect(text).toContain('sum(case when c."value" is null then 0 else c."count" end) over (partition by c."region" order by c."value" rows between unbounded preceding and current row)')
  expect(text).toMatch(/\) r\ngroup by r\."region", r\."side", r\."own"\norder by case when r\."region" is null then 1 else 0 end, r\."region"\nlimit 50001$/)
  // it is the same query inside, and gives the same columns
  expect(writeQuestion(CHECKED_SQL.postgresql, question, TABLES, { today: TODAY } as Asking).names).toEqual(writeQuestion(CHECKED_SQL.postgresql, withEveryValue(question), TABLES, { today: TODAY } as Asking).names)
})

test('a portion, and a part of a question over several sources, have a line for each value: their lines are put together afterwards', () => {
  const plain = sql(withEveryValue(question))
  expect(plain).not.toContain(' over (')
  expect([sql({ ...question, isPart: true }), sql(question, { portion: { lines: 7 } } as Partial<Asking>)].map((text) => text.includes(' over ('))).toEqual([false, false])
  const steps = (asks: CheckedQuestion) => writePipeline(asks, TABLES, { today: TODAY, person: { id: 'u', email: null } } as Asking).stages.map((stage) => Object.keys(stage)[0])
  expect(steps({ ...question, isPart: true })).toEqual(steps({ ...withEveryValue(question), isPart: true }))
  // in documents the group goes through its own lines
  expect(steps(question).filter((step) => step === '$group').length).toBe(3)
  expect(steps(withEveryValue(question)).filter((step) => step === '$group').length).toBe(1)
})
