/** The query for the last day of a stock (#2481), as each database gets it. What it gives is held against a count by hand in `last-days.test.ts` of data-across. */
import { describe, expect, test } from 'bun:test'
import { askableOf, checkQuestion } from '@nexgile/agent-spec/asked'
import { ObjectSchema } from '@nexgile/agent-spec/schema'
import { SQL_ENGINES, type SqlEngine, type TableDescription } from '../../from-sql/index.ts'
import { QUESTION_SQL, writeQuestion, type QuestionTable } from '../index.ts'

const text = { type: 'string', agents_may: ['show', 'group', 'join'] }
const stock = ObjectSchema.parse({
  ...{ state: 'approved', owner: 'role:finance', valid: { from: '2026-01-01', until: null }, source: { kind: 'person', ref: 'finance' } }, id: 'stock', title: 'Stock', table: 'shop.stock', key: ['day', 'site'], fields: { day: { ...text, format: 'date' }, site: text, pieces_in_stock: { type: 'integer', agents_may: ['show', 'add_up'] } },
  questions: { connection: 'erp', rows: [{ who: 'role:boss', all: true }, { who: 'role:south', where: 'site == "south"' }] },
})
const KINDS: Record<string, string> = { day: 'date', site: 'text', pieces_in_stock: 'integer' }
const table = { kind: 'table', schema: 'shop', name: 'stock', columns: Object.entries(KINDS).map(([name, kind]) => ({ name, kind, type: kind, nullable: false })), primaryKey: ['day', 'site'], uniqueKeys: [], foreignKeys: [], rows: 10 } as unknown as TableDescription
const write = (query: string, engine: SqlEngine = 'postgresql', role = 'boss') => {
  const askable = askableOf({ objects: { stock }, links: {}, numbers: {}, examples: {} } as never, ['stock'], () => true, [role])
  const found = checkQuestion(query, askable, { today: '2026-12-15', limit: 100 })
  if (!found.ok) throw new Error(found.problems.map(({ message }) => message).join(' '))
  const own: QuestionTable = { alias: 't0', fields: stock.fields, table, clocks: { from: 'UTC', to: 'UTC' }, seen: askable.tables[0]!.seen?.where ?? null }
  const { parts, values } = writeQuestion(QUESTION_SQL[engine], found.question, new Map([['t0', own]]), { today: '2026-12-15', person: { id: 'u-1', email: null } })
  return { sql: parts.map((one) => (typeof one === 'string' ? one : `{${one}}`)).join('').replace(/\s+/g, ' '), values }
}

test('a sum alone reads the rows of one day, so that an index on the day helps', () => {
  expect(write('SELECT sum(pieces_in_stock) FROM stock').sql).toContain(`where t0."day" = (select max(t0."day") from "shop"."stock" t0 where t0."day" <= date '2026-12-15')`)
  expect(write("SELECT date_trunc('month', day), sum(pieces_in_stock) FROM stock GROUP BY 1").sql).toMatch(/t0\."day" in \(select max\(t0\."day"\) from "shop"\."stock" t0 where .* group by /)
})
test('the last day is the one among the rows that somebody may see, with the value of the condition in its place', () => {
  const { sql, values } = write("SELECT sum(pieces_in_stock) FROM stock", 'postgresql', 'south')
  expect(sql.match(/"site" = \{\d+\}/g)).toHaveLength(2)
  expect(values.filter((one) => one === 'south')).toHaveLength(2)
})
describe('no database gets a query inside of a sum, which some of them refuse', () => {
  test.each(SQL_ENGINES.map((engine) => [engine]))('%s', (engine) => {
    const { sql } = write("SELECT sum(pieces_in_stock), sum(pieces_in_stock) FILTER (WHERE during(day, '2026-11')), count(DISTINCT day) FROM stock", engine as SqlEngine)
    expect(sql.match(/max\(/g)).toHaveLength(2)
    // the rows come out of an inner query, and only there the last day is looked for
    const outer = sql.slice(0, sql.indexOf('from ('))
    expect(outer).toMatch(/sum\(/i)
    expect(outer).not.toContain('max(')
    const inner = sql.slice(sql.indexOf('from ('))
    expect(inner).not.toMatch(/(?:sum|count)\(/i)
  })
})

describe('a year and its period are one number', () => {
  const whole = { type: 'integer', agents_may: ['show', 'group'] }
  const ledger = ObjectSchema.parse({
    state: 'approved', owner: 'role:finance', valid: { from: '2026-01-01', until: null }, source: { kind: 'person', ref: 'finance' }, id: 'ledger', title: 'Ledger', table: 'shop.ledger', key: ['account_no', 'fiscal_year', 'period'],
    fields: { account_no: text, fiscal_year: whole, period: whole, balance: { type: 'integer', agents_may: ['show', 'add_up'] } }, questions: { connection: 'erp', rows: [{ who: 'role:boss', all: true }, { who: 'role:south', where: 'account_no == "S-1"' }] },
  })
  const kinds: Record<string, string> = { account_no: 'text', fiscal_year: 'integer', period: 'integer', balance: 'integer' }
  const described = { ...table, name: 'ledger', columns: Object.entries(kinds).map(([name, kind]) => ({ name, kind, type: kind, nullable: true })), primaryKey: ['account_no', 'fiscal_year', 'period'] } as TableDescription
  const sqlOf = (query: string, engine: SqlEngine, role = 'boss') => {
    const askable = askableOf({ objects: { ledger }, links: {}, numbers: {}, examples: {} } as never, ['ledger'], () => true, [role])
    const found = checkQuestion(query, askable, { today: '2026-12-15', limit: 100 })
    if (!found.ok) throw new Error(found.problems.map(({ message }) => message).join(' '))
    const own: QuestionTable = { alias: 't0', fields: ledger.fields, table: described, clocks: { from: 'UTC', to: 'UTC' }, seen: askable.tables[0]!.seen?.where ?? null }
    return writeQuestion(QUESTION_SQL[engine], found.question, new Map([['t0', own]]), { today: '2026-12-15', person: { id: 'u-1', email: null } }).parts.map((one) => (typeof one === 'string' ? one : `{${one}}`)).join('').replace(/\s+/g, ' ')
  }
  test.each(SQL_ENGINES.map((engine) => [engine]))('%s', (engine) => {
    const all = sqlOf('SELECT sum(balance) FROM ledger', engine as SqlEngine, 'south')
    const [, time, inner] = /where (?:.* and )?(\(.+?\* 100.+?\)) = \(select max\((.+?\* 100.+?\))\) from /.exec(all) ?? []
    expect([time === undefined, inner === time]).toEqual([false, true])
    // only the rows that somebody may see say which one is the last
    expect(all.match(/account_no.{0,40}?\{\d+\}/g)!.length).toBe(2)
    expect(sqlOf('SELECT fiscal_year, sum(balance) FROM ledger GROUP BY fiscal_year', engine as SqlEngine)).toMatch(/ in \(select max\(.+ group by t0\..fiscal_year.\)/)
  })
})
