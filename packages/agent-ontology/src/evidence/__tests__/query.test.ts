/** What comes out of a query that a person wrote, seen from the read that takes it. */
import { describe, expect, test } from 'bun:test'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { changesFor, columnsByField, databaseEvidence, nameTwice, type DatabaseNeed, type Facts, type QueryColumn, withNew } from '../index.ts'
import { databaseOf, evidenceIn, needsFor, say } from './entries.ts'

const text: DataSchema = { type: 'string' }
const amount: DataSchema = { type: 'string', format: 'decimal' }
const needOf = (output: DataSchema): DatabaseNeed => needsFor({ reads: { open: { title: 'Open bills', connection: 'erp', call: { query: 'select * from v_open', limit: 10 }, input: { type: 'object', properties: {} }, output } } })[0] as DatabaseNeed
const rows = (properties: Record<string, DataSchema>, ...required: string[]): DataSchema => ({ type: 'array', items: { type: 'object', properties, required } })
const BILLS = needOf(rows({ billId: text, total: amount, holder: text }, 'billId', 'total'))

const col = (name: string, kind: QueryColumn['kind'] = 'text', type: string = kind): QueryColumn => ({ name, kind, type })
const VIEW = [col('billid'), col('total', 'decimal'), col('holder'), col('changed', 'moment')]
const look = (need: DatabaseNeed, columns: QueryColumn[]) => evidenceIn(databaseEvidence(need, databaseOf([]), 'Open bills', { kind: 'columns', columns }))
/** What is told when these columns came out at first, and now those. Null: nobody has looked before. */
const told = (before: QueryColumn[] | null, now: QueryColumn[], need = BILLS) => say(changesFor(before && look(need, before).facts, look(need, now)))
const without = (name: string, ...more: QueryColumn[]) => [...VIEW.filter((one) => one.name !== name), ...more]

describe('is no change', () => {
  test('the same columns, others beside them, and another order', () => {
    expect(told(null, VIEW)).toEqual([])
    expect(told(VIEW, VIEW)).toEqual([])
    expect(told(VIEW, [col('region'), ...VIEW.toReversed()])).toEqual([])
  })
  test('whatever happens to a column that the read does not take', () => {
    expect(told(VIEW, without('changed'))).toEqual([])
    expect(told(VIEW, without('changed', col('changed', 'text')))).toEqual([])
    expect(told(VIEW, without('changed', col('altered', 'moment')))).toEqual([])
  })
  test('a name that is written with other capitals', () => { expect(told(VIEW, without('billid', col('BillId')))).toEqual([]) })
})

describe('stops the read', () => {
  test('a column that it takes is gone, whether the output needs it or not: without it, a read goes on and leaves the field out', () => {
    expect(told(VIEW, without('total'))).toEqual(['broken: The column "total" that the query of "Open bills" gives is gone.'])
    expect(told(VIEW, without('holder'))).toEqual(['broken: The column "holder" that the query of "Open bills" gives is gone.'])
    expect(told(VIEW, without('billid'))).toEqual(['broken: The column "billId" that the query of "Open bills" gives is gone.'])
  })
  test('with the new name, when exactly one new column fits', () => {
    expect(told(VIEW, without('holder', col('owner')))).toEqual(['broken: The column "holder" that the query of "Open bills" gives is gone. Perhaps it is "owner" now: that is new, and also "text".'])
    expect(told(VIEW, without('holder', col('owner'), col('region')))).toEqual(['broken: The column "holder" that the query of "Open bills" gives is gone.'])
    expect(told(VIEW, without('holder', col('owner', 'integer')))).toEqual(['broken: The column "holder" that the query of "Open bills" gives is gone.'])
  })
  test('a column is of another sort', () => {
    expect(told(VIEW, without('holder', col('holder', 'integer')))).toEqual(['broken: The column "holder" that the query of "Open bills" gives was "text" and is a whole number now.'])
    expect(told(VIEW, without('holder', { name: 'holder', kind: 'list', items: 'text', type: 'list of text' }))).toMatchObject([expect.stringContaining('was "text" and is a list of text now.')])
  })
  test('two columns have one name now, also when the read takes neither of them', () => {
    expect(told(VIEW, [...VIEW, col('holder')])).toEqual(['broken: Two columns that the query of "Open bills" gives have the name "holder", so each read is refused.'])
    expect(told(VIEW, [...VIEW, col('changed')])).toEqual(['broken: Two columns that the query of "Open bills" gives have the name "changed", so each read is refused.'])
    expect(told(VIEW, [...VIEW, col('')])).toEqual(['broken: A column that the query of "Open bills" gives has no name, so each read is refused.'])
  })
  test('a second column that could be the field too, with other capitals: nobody knows which one is meant', () => {
    expect(told(VIEW, [...VIEW, col('BILLID')])).toEqual(['broken: The column "billId" that the query of "Open bills" gives is gone. Several columns could be it now: "billid", "BILLID".'])
  })
})

test('the owner is asked when a column has another type of the same sort, as for a table', () => {
  expect(told(VIEW, without('total', col('total', 'decimal', 'measured number')))).toEqual(['maybe: The column "total" that the query of "Open bills" gives has another type. Now: "measured number". Before: "decimal".'])
})

describe('at the first look', () => {
  test('a field that the output needs and no column gives is wrong, and one that need not be there is a question', () => {
    expect(told(null, without('total'))).toEqual(['broken: The column "total" that the query of "Open bills" gives is gone.'])
    expect(told(null, without('holder'))).toEqual(['maybe: The column "holder" that the query of "Open bills" gives is not there.'])
  })
  test('a column that can never be the field is wrong', () => {
    expect(told(null, without('total', col('total', 'date')))).toEqual(['broken: The entry has a decimal for the column "total" that the query of "Open bills" gives, and there it is "date".'])
  })
})

test('a single value, and a list of single values, come from the first column, whatever its name is', () => {
  for (const output of [{ type: 'array', items: amount }, amount] satisfies DataSchema[]) {
    const need = needOf(output)
    expect(told([col('sum', 'decimal'), col('x')], [col('total', 'decimal')], need)).toEqual([])
    expect(told([col('sum', 'decimal')], [col('sum', 'date')], need)).toEqual(['broken: The first column that the query of "Open bills" gives was "decimal" and is "date" now.'])
    expect(told([col('sum', 'decimal')], [], need)).toEqual(['broken: The first column that the query of "Open bills" gives is gone.'])
  }
})

test('facts of before, with a fact for each column under another place, are no change, and are known from now on', () => {
  const before: Facts = { 'query.total': { what: 'the column "total" that the query of "Open bills" gives', sort: 'number' }, 'query.changed': { what: 'the column "changed" that the query of "Open bills" gives', sort: 'date-time without a zone' } }
  const now = look(BILLS, VIEW)
  expect(changesFor(before, now)).toEqual([])
  const next = withNew(before, now.facts)!
  expect(say(changesFor(next, look(BILLS, without('holder', col('owner')))))).toEqual(['broken: The column "holder" that the query of "Open bills" gives is gone. Perhaps it is "owner" now: that is new, and also "text".'])
})

describe('which column gives a field', () => {
  const given = (fields: string[], columns: string[]) => Object.fromEntries(columnsByField(fields, columns))
  test('the one with its name comes first, then the only one that differs in capitals', () => {
    expect(given(['orderId', 'total'], ['orderid', 'TOTAL'])).toEqual({ orderId: 0, total: 1 })
    expect(given(['owner'], ['OWNER', 'owner'])).toEqual({ owner: 1 })
    expect(given(['owner'], ['OWNER', 'Owner'])).toEqual({})
  })
  test('a column that has the name of one field gives no other one', () => {
    expect(given(['id', 'ID'], ['id'])).toEqual({ id: 0 })
    expect(given(['id', 'ID'], ['Id'])).toEqual({})
  })
  test('a name that is there twice, or none', () => {
    expect(given(['orderId'], ['x', 'orderid', 'orderid'])).toEqual({ orderId: 1 })
    expect([nameTwice(['a', 'b']), nameTwice(['a', 'b', 'a']), nameTwice(['a', '']), nameTwice([])]).toEqual([undefined, 'a', '', undefined])
  })
})
