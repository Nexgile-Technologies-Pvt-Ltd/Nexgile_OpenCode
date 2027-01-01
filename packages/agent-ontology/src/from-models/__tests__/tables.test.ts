/** What the product keeps of a table of a source, as the readers of models take it. */
import { describe, expect, test } from 'bun:test'
import { wordsOfType, writtenType } from '../../from-sql/written.ts'
import { kindOfType } from '../sql/column.ts'
import { describedFrom, knownTable, type ReadTable } from '../tables.ts'

const column = (name: string, type: string, shown = 'all') => ({ name, type, about: null, shown })
const orders: ReadTable = {
  schema: 'sales', name: 'orders', kind: 'table', about: 'One row for each order', rows: 1_200, primaryKey: ['id'],
  columns: [{ ...column('id', 'integer'), about: 'Its number' }, column('customer_id', 'bigint'), column('total', 'numeric(12,2)'), column('ordered_at', 'timestamp with time zone'), column('tags', 'text[]'), column('iban', 'text', 'last_four'), column('shape', 'made_by_us')],
  references: [{ columns: ['customer_id'], to: { schema: 'sales', name: 'customers' }, toColumns: ['id'] }],
}

test('a table with its columns, its key and its links', () => {
  expect(describedFrom(orders, 'postgresql')).toEqual({
    schema: 'sales', name: 'orders', kind: 'table', comment: 'One row for each order', primaryKey: ['id'], uniqueKeys: [], rows: { count: 1_200, how: 'statistics' }, readable: true,
    columns: [
      { name: 'id', type: 'integer', kind: 'integer', nullable: true, comment: 'Its number' }, { name: 'customer_id', type: 'bigint', kind: 'integer', nullable: true }, { name: 'total', type: 'numeric(12,2)', kind: 'decimal', nullable: true },
      { name: 'ordered_at', type: 'timestamp with time zone', kind: 'moment', nullable: true }, { name: 'tags', type: 'text[]', kind: 'list', items: 'text', nullable: true }, { name: 'iban', type: 'text', kind: 'text', nullable: true },
      { name: 'shape', type: 'made_by_us', kind: 'other', nullable: true },
    ],
    foreignKeys: [{ name: 'r0', columns: ['customer_id'], to: { schema: 'sales', name: 'customers' }, toColumns: ['id'] }],
  })
  // nobody has read the keys yet
  expect(describedFrom({ ...orders, rows: null, primaryKey: null, references: null }, 'postgresql')).toMatchObject({ primaryKey: null, foreignKeys: [], rows: { count: null, how: 'unknown' } })
})
test('a type means what it means in its own system, and something is known of one that nobody has here', () => {
  const kindIn = (type: string, system: string) => describedFrom({ ...orders, columns: [column('x', type)] }, system).columns[0]!.kind
  expect([kindIn('DATE', 'oracle'), kindIn('DATE', 'snowflake'), kindIn('bit', 'sqlserver'), kindIn('bit', 'mysql'), kindIn('tinyint(1)', 'mysql')]).toEqual(['moment', 'date', 'boolean', 'integer', 'boolean'])
  expect([kindIn('DECIMAL(10,2)', 'teradata'), kindIn('VARCHAR(20)', 'teradata'), kindIn('PERIOD', 'teradata')]).toEqual(['decimal', 'text', 'other'])
})
test('a column that is shown in part is closed for numbers', () => {
  expect([...knownTable({ source: 'erp', system: 'postgresql', table: orders }).closed!]).toEqual(['iban'])
  expect(knownTable({ source: 'erp', system: 'postgresql', table: { ...orders, columns: [column('id', 'integer')] } }).closed).toBeUndefined()
})
describe('the kind of a type, by its name in any system', () => {
  test.each([
    ['integer', 'int INT64 integer int8 bigint(20) tinyint(1) byteint bigserial long year number(38,0) numeric(10)'], ['decimal', 'number numeric(12,2) money smallmoney bignumeric binary_double float8 double'],
    ['text', 'text ntext bpchar citext xml name varchar(3) character nvarchar(max) STRING clob'], ['list', 'text[] integer[] ARRAY<INT64> list'], ['moment', 'timestamptz timestamp_ntz(9) datetime2 smalldatetime'], ['binary', 'bytea bytes BINARY(16) longblob'],
    ['boolean', 'bool boolean bit'], ['date', 'date DATE'], ['json', 'jsonb variant STRUCT<a> map super'], ['uuid', 'uuid uniqueidentifier'], ['time', 'time time(3)'],
  ])('%s', (kind, types) => { for (const type of types.split(' ')) expect([type, kindOfType(type)]).toEqual([type, kind as never]) })
  test('one of a few words is a text, and they are all known or none', () => {
    for (const type of [`enum('new', 'it''s paid', 'a (b), c')`, `enum('>5','<5')`, `enum('a', …)`]) expect([type, writtenType(type, 'postgresql')]).toEqual([type, { kind: 'text' }])
    expect(writtenType(`enum('a', 'b')[]`, 'postgresql')).toEqual({ kind: 'list', items: 'text' })
    expect([`enum('new', 'it''s paid', 'a (b), c')`, `enum('a','b')[]`, `enum('')`].map(wordsOfType)).toEqual([['new', "it's paid", 'a (b), c'], ['a', 'b'], ['']])
    for (const type of ['numeric(12,2)', `enum('a', 'b', …)`, `enum('a', 'b…`, 'enum()', `enum('a' 'b')`, `varchar('a')`]) expect([type, wordsOfType(type)]).toEqual([type, undefined])
  })
  test('with the schema of an extension of PostgreSQL in front, and nowhere else', () => {
    expect(['public.citext', '"My types".citext', 'extensions.vector(3)', 'public.geometry(Point,4326)', 'shop.citext_old', 'shop.mood'].map((type) => writtenType(type, 'postgresql').kind)).toEqual(['text', 'text', 'json', 'json', 'other', 'other'])
    expect(writtenType('public.citext[]', 'postgresql')).toEqual({ kind: 'list', items: 'text' })
    expect(writtenType('public.citext', 'sqlserver').kind).toBe('other')
  })
  test('nothing for what nobody knows here', () => { for (const type of ['interval', 'int4range', 'geography', 'bit varying(3)', '', 'made_by_us']) expect([type, kindOfType(type)]).toEqual([type, undefined]) })
})
