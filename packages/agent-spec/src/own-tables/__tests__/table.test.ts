import { describe, expect, test } from 'bun:test'
import { columnTypeOf, readTable, type TableFields } from '../table.ts'
import { writeTable } from '../csv.ts'

const FIELDS: TableFields = {
  no: { type: 'string', column: 'Order No' }, pieces: { type: 'integer' }, amount: { type: 'string', format: 'decimal' }, day: { type: 'string', format: 'date' }, at: { type: 'string', format: 'date-time' }, paid: { type: 'boolean' },
}
const HEAD = 'Order No,pieces,amount,day,at,paid\n'
const read = (texts: string | readonly string[], more: { fields?: TableFields; key?: string[]; names?: string[] } = {}) => {
  const rows: Array<Array<string | null>> = []
  const found = readTable({ parts: new Map([texts].flat().map((text, index) => [index + 1, text])), fields: more.fields ?? FIELDS, key: more.key ?? [] }, (row) => rows.push(row), more.names)
  return { ...found, taken: rows }
}

test('each row gives the values of the fields, in the order in which somebody asks for them', () => {
  const text = `${HEAD}"A,1",3,-12.50,2026-03-14,2026-03-14T09:30:00+01:00,true\n,,,,,\n`
  expect(read(text)).toEqual({ headings: ['Order No', 'pieces', 'amount', 'day', 'at', 'paid'], rows: 2, problems: [], taken: [['A,1', '3', '-12.50', '2026-03-14', '2026-03-14T09:30:00+01:00', 'true'], [null, null, null, null, null, null]] })
  expect(read(text, { names: ['amount', 'no'] }).taken).toEqual([['-12.50', 'A,1'], [null, null]])
})

test('a table goes on in the next file', () => {
  const texts = writeTable(['Order No', 'pieces'], Array.from({ length: 500 }, (_, index) => [`A${index}`, String(index)]), 1_000)
  const { rows, problems, taken } = read(texts, { fields: { no: FIELDS.no!, pieces: FIELDS.pieces! }, key: ['no'] })
  expect([texts.length > 3, rows, problems, taken[499]]).toEqual([true, 500, [], ['A499', '499']])
})

test('a value fits its field or is named with its line', () => {
  const lines = ['A1,3,1,2026-03-14,2026-03-14T00:00:00Z,true', 'A2,3.5,1,,,', 'A3,,1.234,56,,', 'A4,,"1,5",,,', 'A5,,,14.03.2026,,', 'A6,,,2026-02-30,,', 'A7,,,,2026-03-14T09:30:00,', 'A8,,,,,yes', 'A9,,1e5,,,', '"A\n10",,.5,,,', 'A11,,,,2026-03-14,']
  expect(read(HEAD + lines.join('\n')).problems).toEqual([
    { why: 'value', part: 1, line: 3, field: 'pieces', shown: '3.5', type: 'whole' },
    { why: 'value', part: 1, line: 4, field: 'day', shown: '56', type: 'date' },
    { why: 'value', part: 1, line: 5, field: 'amount', shown: '1,5', type: 'decimal' },
    { why: 'value', part: 1, line: 6, field: 'day', shown: '14.03.2026', type: 'date' },
    { why: 'value', part: 1, line: 7, field: 'day', shown: '2026-02-30', type: 'date' },
    { why: 'value', part: 1, line: 8, field: 'at', shown: '2026-03-14T09:30:00', type: 'time' },
    { why: 'value', part: 1, line: 9, field: 'paid', shown: 'yes', type: 'boolean' },
    { why: 'value', part: 1, line: 10, field: 'amount', shown: '1e5', type: 'decimal' },
    { why: 'value', part: 1, line: 11, field: 'amount', shown: '.5', type: 'decimal' },
    { why: 'value', part: 1, line: 13, field: 'at', shown: '2026-03-14', type: 'time' },
  ])
})

describe('a table that is not whole', () => {
  const two: TableFields = { a: { type: 'string' }, b: { type: 'string' } }
  const why = (texts: string | readonly string[], more: Parameters<typeof read>[1] = {}) => read(texts, { fields: two, ...more }).problems
  test('has a line with other cells, or a quotation mark that ends nowhere', () => {
    expect(why('a,b\n1,2,3\n1\n1,2\n')).toEqual([{ why: 'cells', part: 1, line: 2, cells: 3, headings: 2 }, { why: 'cells', part: 1, line: 3, cells: 1, headings: 2 }])
    expect(why(['a,b\n1,2\n', 'a,b\n1,"2\n3,4\n'])).toEqual([{ why: 'open_quote', part: 2, line: 2 }])
  })
  test('has a first line that nobody can use', () => {
    expect(why('a,,b\n1,2,3')).toEqual([{ why: 'no_heading', part: 1, line: 1, place: 2 }])
    expect(why('a,b,a\n1,2,3')).toEqual([{ why: 'same_heading', part: 1, line: 1, heading: 'a' }])
    expect(why('\n\n')).toEqual([{ why: 'no_heading', part: 1, line: 1, place: 1 }])
    expect(why(['a,b\n1,2', 'b,a\n1,2'])).toEqual([{ why: 'other_headings', part: 2 }])
  })
  test('lacks a part', () => {
    expect(readTable({ parts: new Map([[1, 'a,b\n1,2'], [3, 'a,b\n1,2']]), fields: two }).problems).toEqual([{ why: 'no_part', part: 2 }])
    expect(readTable({ parts: new Map([[2, 'a,b\n1,2']]), fields: two }).problems).toEqual([{ why: 'no_part', part: 1 }])
  })
  test('lacks a column, or has one that no cell can hold', () => {
    expect(why('a,B\n1,2\n')).toEqual([{ why: 'no_column', field: 'b', heading: 'b', headings: ['a', 'B'] }])
    expect(why('a\n1\n', { fields: { a: { type: 'array', items: { type: 'string' } } as never } })).toEqual([{ why: 'no_type', field: 'a' }])
  })
  test('has two rows with one key, or a row without it', () => {
    expect(why(['a,b\n1,2\n1,3\n', 'a,b\n1,2\n,4\n'], { key: ['a', 'b'] })).toEqual([{ why: 'same_key', part: 2, line: 2, first: { part: 1, line: 2 }, key: ['a', 'b'] }, { why: 'empty_key', part: 2, line: 3, field: 'a' }])
  })
  test('says at most twenty of its mistakes', () => expect(why(`a,b\n${'1\n'.repeat(1_000)}`)).toHaveLength(20))
  test('has more rows than one may have', () => expect(why(`a,b\n${'1,2\n'.repeat(200_001)}`)).toEqual([{ why: 'too_many_rows', part: 1, line: 200_002 }]))
})

test('what a cell for a field holds', () => {
  expect([{ type: 'string' }, { type: 'string', format: 'email' }, { type: 'string', format: 'decimal' }, { type: 'object' }, { type: 'integer' }].map((field) => columnTypeOf(field as never))).toEqual(['text', 'text', 'decimal', null, 'whole'])
})
