/** What somebody reads of an amount that its source keeps in cents (#2215). What a database answers is made up here; `kept-in.integration.ts` of the Runtime asks real ones. */
import { expect, test } from 'bun:test'
import { type Askable, askableOf, checkQuestion } from '@nexgile/agent-spec/asked'
import type { TableDescription } from '../../from-sql/describe.ts'
import { QUESTION_SQL, writeQuestion } from '../index.ts'

const amount = (more: object = {}) => ({ type: 'string', format: 'decimal', agents_may: ['show', 'add_up'], ...more })
const fields = { no: { type: 'integer' }, net: amount({ currency: 'EUR', kept_in: 'hundredths' }), full: amount({ currency: 'EUR' }), kurs: amount(), pieces: { type: 'integer', agents_may: ['show', 'add_up'] } }
const bill = { id: 'bill', title: 'Bills', connection: 'erp', table: 'bill', key: ['no'], state: 'approved', fields, questions: { connection: 'erp', rows: [{ who: 'all', all: true }] } }
const number = (formula: string) => ({ id: 'turnover', title: 'Turnover', object: 'bill', formula, unit: 'EUR', state: 'approved' })
const askable = (formula: string): Askable => askableOf({ objects: { bill }, links: {}, numbers: { turnover: number(formula) }, things: {}, matches: {}, examples: {} } as never, ['bill'], () => true)
const table: TableDescription = {
  schema: 'public', name: 'bill', kind: 'table', primaryKey: ['no'], uniqueKeys: [], foreignKeys: [], rows: { count: 3, how: 'counted' }, readable: true,
  columns: Object.keys(fields).map((name) => ({ name, kind: name === 'net' || name === 'no' || name === 'pieces' ? 'integer' : 'decimal', type: name === 'full' || name === 'kurs' ? 'numeric' : 'bigint', nullable: false })),
}
/** What stands in the answer, when this comes out of the database. */
function read(query: string, cell: string, formula = 'sum(net)'): string | null | undefined {
  const map = askable(formula)
  const checked = checkQuestion(query, map, { today: '2027-01-02', limit: 10 })
  if (!checked.ok) throw new Error(checked.problems.map(({ message }) => message).join(' '))
  const asked = writeQuestion(QUESTION_SQL.postgresql, checked.question, new Map(checked.question.tables.map(({ as }) => [as, { alias: as, fields: map.tables[0]!.fields, table, clocks: { from: 'UTC', to: 'UTC' }, seen: null }])), { today: '2027-01-02', person: null } as never)
  return asked.read(asked.names.map(() => cell))?.[0]
}

test('times an exchange rate it has two digits, as it had when somebody divided the cents', () => {
  const said = '499824.5233230'
  expect(['sum(net * kurs)', 'sum(kurs * net)', 'sum(net) * 1.1 + sum(net * kurs)'].map((formula) => read('SELECT turnover FROM bill', said, formula))).toEqual(['499824.52', '499824.52', '1049631.5'])
  // in a question of somebody's own as well, and what nothing was done to has all that it has
  expect([read('SELECT sum(net * kurs) AS n FROM bill', said), read('SELECT sum(net * pieces) AS n FROM bill', '47.1100'), read('SELECT sum(net) AS n FROM bill', '47.125')]).toEqual(['499824.52', '47.11', '47.125'])
  // an amount that the source has in full is shown as before
  expect(read('SELECT turnover FROM bill', said, 'sum(full * kurs)')).toBe('499824.523323')
})
