/** The SQL of SQL Server, without a server. */
import { describe, expect, test } from 'bun:test'
import { readQuery } from '@nexgile/agent-spec/schema'
import type { Condition, Question, Scalar } from '../driver.ts'
import { changingWord, comparedBy, describeText, namesInQuery, queryText, tableText, type Described } from '../sqlserver.ts'
import { ATTACKS } from './attacks.ts'

type Table = Extract<Question, { kind: 'table' }>
const TYPES: Record<string, string> = { id: 'nvarchar(50)', n: 'decimal(10,2)', at: 'datetime', due: 'date', open: 'bit', photo: 'varbinary(max)', note: 'text', guid: 'uniqueidentifier', any: 'sql_variant', made: 'datetimeoffset(7)', code: 'varchar(20)' }
const described = new Map<string, Described>(Object.entries(TYPES).map(([name, type]) => [name, { name, type, canBeEmpty: name !== 'id', collation: /char|text/.test(type) ? 'Latin1_General_CI_AS' : null }]))
const table = (more: Partial<Table> = {}): Table => ({ kind: 'table', table: ['shop', 'orders'], columns: [['id', 'id']], where: [], order: [], ...more })
const whereOf = (condition: Condition) => {
  const { text, values } = tableText(table({ where: [condition] }), 1, described, 'Europe/Berlin')
  return [text.split(' where ')[1]!, ...values]
}
const SAME = (a: string, b: string) => `upper(${a} collate Latin1_General_100_CI_AS) collate Latin1_General_100_BIN2 = upper(${b} collate Latin1_General_100_CI_AS) collate Latin1_General_100_BIN2`

describe('a table', () => {
  test('names in brackets, one row more than the limit, and an order with empty values at the end', () => {
    expect(tableText(table({ table: ['a', 'b]c'], columns: [['x', 'id'], ['y', 'photo'], ['z', 'note'], ['v', 'any']], order: [{ column: 'id', down: false }, { column: 'n', down: true }] }), 5, described, 'UTC').text).toBe(
      'select top (6) [id] as c0, case when [photo] is null then null else 1 end as c1, cast([note] as nvarchar(max)) as c2, cast([any] as nvarchar(4000)) as c3 from [a].[b]]c] order by [b]]c].[id] asc, [b]]c].[n] desc',
    )
    // going down it has them at the end by itself, as an index does
    const up = (where: Condition[]) => tableText(table({ where, order: [{ column: 'n', down: false }] }), 5, described, 'UTC').text.split(' order by ')[1]
    expect(up([])).toBe('case when [orders].[n] is null then 1 else 0 end, [orders].[n] asc')
    expect(up([{ column: 'n', is: 'more', value: 5 }])).toBe('[orders].[n] asc')
    expect(describeText(table({ where: [{ column: 'n', is: 'is_empty' }], order: [{ column: 'id', down: true }, { column: 'due', down: true }] }))).toBe('select [id] as c0, [n] as c1, [due] as c2 from [shop].[orders]')
  })

  test('a value has the type of its column', () => {
    expect(whereOf({ column: 'id', is: 'equals', value: 'a' })).toEqual([`([id] = @p1 and ${SAME('[id]', '@p1')})`, 'a'])
    expect(whereOf({ column: 'id', is: 'not_equals', value: 'a' })).toEqual([`([id] is null or not ([id] = @p1 and ${SAME('[id]', '@p1')}))`, 'a'])
    expect(whereOf({ column: 'note', is: 'equals', value: 'a' })[0]).toStartWith('(cast([note] as nvarchar(max)) = @p1 and ')
    // in the signs of the column too, so that its index is used
    expect(whereOf({ column: 'code', is: 'equals', value: 'a' })).toEqual([`([code] = cast(@p1 collate Latin1_General_CI_AS as varchar(8000)) and [code] = @p1 and ${SAME('cast([code] as nvarchar(4000))', '@p1')})`, 'a'])
    expect(whereOf({ column: 'code', is: 'begins_with', value: 'a' })[0]).toStartWith("([code] like cast(@p1 collate Latin1_General_CI_AS as varchar(8000)) escape N'\\' and [code] like @p1 escape N'\\' and ")
    expect(whereOf({ column: 'n', is: 'equals', value: '1.250' })).toEqual(['[n] = cast(@p1 as decimal(38, 3))', '1.250'])
    expect(whereOf({ column: 'n', is: 'one_of', values: [1, 0.5] })).toEqual(['([n] = cast(@p1 as decimal(38, 0)) or [n] = cast(@p2 as decimal(38, 1)))', '1', '0.5'])
    expect(whereOf({ column: 'at', is: 'less', value: '2027-07-01T10:00:00Z' })).toEqual(['[at] < cast(@p1 as datetime2)', '2027-07-01T11:59:59.9995'])
    expect(whereOf({ column: 'at', is: 'equals', value: '2027-07-01T10:00:00.003Z' })).toEqual(['([at] >= cast(@p1 as datetime2) and [at] < cast(@p2 as datetime2))', '2027-07-01T12:00:00.0025', '2027-07-01T12:00:00.0035'])
    expect(whereOf({ column: 'at', is: 'equals', value: '2027-07-01T10:00:00.0031Z' })).toEqual(['1 = 0'])
    expect(whereOf({ column: 'made', is: 'at_least', value: '2027-07-01' })).toEqual(['[made] >= cast(@p1 as datetimeoffset)', '2027-06-30T22:00:00Z'])
    expect(whereOf({ column: 'due', is: 'at_most', value: '2027-07-01' })).toEqual(['[due] <= cast(@p1 as date)', '2027-07-01'])
    expect(whereOf({ column: 'open', is: 'equals', value: true })).toEqual(['[open] = cast(@p1 as bit)', 'true'])
    expect(whereOf({ column: 'id', is: 'one_of', values: [] })).toEqual(['1 = 0'])
    expect(whereOf({ column: 'id', is: 'is_empty' })).toEqual(["([id] is null or [id] = N'')"])
    expect(whereOf({ column: 'n', is: 'is_empty' })).toEqual(['[n] is null'])
    expect(whereOf({ column: 'id', is: 'begins_with', value: '5%_[\\' })).toEqual([`([id] like @p1 escape N'\\' and ${SAME('left([id], 5)', '@p2')})`, '5\\%\\_\\[\\\\%', '5%_[\\'])
    const misfits: Array<[string, Scalar]> = [['n', 'a'], ['n', true], ['open', 'yes'], ['open', 2], ['due', '1'], ['photo', 'a'], ['guid', 'a'], ['at', 7]]
    for (const [column, value] of misfits) expect(() => whereOf({ column, is: 'equals', value })).toThrow(`The value for "${column}" does not fit`)
  })

  test('no attack becomes a part of the text', () => {
    const [text] = whereOf({ column: 'id', is: 'equals', value: 'plain' })
    for (const value of ATTACKS) expect(whereOf({ column: 'id', is: 'equals', value })).toEqual([text!, value])
  })
})

describe('a query', () => {
  const of = (text: string, values: Record<string, Scalar | Scalar[] | null>) => queryText({ kind: 'query', parts: readQuery(text).parts, values: new Map(Object.entries(values)) })

  test('its parameters have the types of their values', () => {
    expect(of('select :a, :b, :c, :d, :e, :a, :f', { a: 'x', b: 5, c: 1.25, d: true, e: null, f: ['x', 1] })).toEqual({
      text: 'select @p1, cast(@p2 as bigint), cast(@p3 as decimal(38, 2)), cast(@p4 as bit), @p5, @p1, @p6',
      values: ['x', '5', '1.25', '1', null, '["x",1]'],
      declared: '@p1 nvarchar(4000), @p2 nvarchar(4000), @p3 nvarchar(4000), @p4 nvarchar(4000), @p5 nvarchar(4000), @p6 nvarchar(4000)',
    })
    expect(of('select :a', { a: 'x'.repeat(4_001) }).declared).toBe('@p1 nvarchar(max)')
  })

  test('words that change something, and the same words where they are only text', () => {
    const word = (text: string) => changingWord(readQuery(text).parts)
    for (const [text, found] of [
      ['select 1 delete from a', 'delete'], ['select 1\nDELETE\nfrom a', 'delete'], ['select * into b from a', 'into'], ['select 1 exec sp_who', 'exec'], ['select 1/**/update a set b = 1', 'update'], ["select '' insert a values (1)", 'insert'], ['select 1 as [a] drop table a', 'drop'],
      ['with a as (select 1 as x) merge a using b on 1 = 1 when matched then delete', 'merge'], ["select 1 as id waitfor delay '1'", 'waitfor'], ['select 1 where 1=1 begin select 2 end', 'begin'],
    ]) expect({ text, found: word(text!) }).toEqual({ text: text!, found: found! })
    for (const text of ["select 'delete from a' as a", 'select [delete], "update" from a', 'select a -- drop table b\nfrom c', 'select /* exec x */ a from b', 'select deleted, updated_at, last_update, @@rowcount, a.inserted from b', "select 'it''s' + ' delete ' from a", 'select [a]] delete ] from b', 'select a from t where b = :delete_me']) expect({ text, found: word(text) }).toEqual({ text, found: null })
  })

  test('the tables that it names', () => {
    const names = (text: string) => namesInQuery(readQuery(text).parts)
    expect(names('select * from shop.a')).toEqual(['shop.a'])
    expect(names('select * from [shop].[a b] x join "c" on 1 = 1 left outer join db.shop.[d]]e] y on 1 = 1')).toEqual(['[shop].[a b]', '"c"', 'db.shop.[d]]e]'])
    expect(names('select * from a x, shop.b as y, c where d in (select e from f)')).toEqual(['a', 'shop.b', 'c', 'f'])
    expect(names("select ' from x ' as a -- from y\nfrom z cross apply g(1)")).toEqual(['z', 'g'])
    expect(names('select 1 as a')).toEqual([])
    expect(names('select * from Größen')).toEqual(['Größen'])
  })
})

test('two texts are one value for a collation by its name', () => {
  const same = (collation: string, a: string, b: string): boolean => comparedBy(collation)(a) === comparedBy(collation)(b)
  const said = (collation: string) => [['open', 'Open '], ['open', 'open  '], ['Straße', 'STRASSE'], ['fermé', 'Ferme'], ['fermé', 'ferme'], ['iptal', 'IPTAL'], ['ıslak', 'ISLAK'], [' open', 'open']].map(([a, b]) => Number(same(collation, a!, b!))).join('')
  expect(Object.fromEntries(['SQL_Latin1_General_CP1_CI_AS', 'Latin1_General_100_CI_AS_SC_UTF8', 'Latin1_General_CI_AI', 'Latin1_General_CS_AS', 'French_CS_AI', 'Latin1_General_BIN2', 'Turkish_CI_AS', 'Azeri_Latin_100_CI_AS'].map((collation) => [collation, said(collation)]))).toEqual({
    SQL_Latin1_General_CP1_CI_AS: '11100100', Latin1_General_100_CI_AS_SC_UTF8: '11100100', Latin1_General_CI_AI: '11111100', Latin1_General_CS_AS: '01000000', French_CS_AI: '01001000', Latin1_General_BIN2: '01000000',
    Turkish_CI_AS: '11100010', Azeri_Latin_100_CI_AS: '11100010',
  })
})
