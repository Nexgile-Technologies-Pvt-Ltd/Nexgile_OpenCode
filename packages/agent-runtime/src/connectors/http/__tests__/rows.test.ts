/** Tables that come as a text: which cell becomes which field, and what is no answer (docs/agents/xml.md). */
import { describe, expect, test } from 'bun:test'
import type { CsvAnswer, DataSchema } from '@nexgile/agent-spec/schema'
import { atOnce } from '../../../clock/index.ts'
import { rowsOf } from '../rows.ts'

type Fields = Record<string, unknown>
const TEXT = { type: 'string' }
const AMOUNT = { type: 'string', format: 'decimal' }
const rows = (text: string, more: Partial<CsvAnswer> = {}, properties: Fields | null = null) =>
  atOnce(rowsOf(text, { kind: 'csv', limit: 100, ...more }, properties && ({ type: 'array', items: { type: 'object', properties, required: [] } } as unknown as DataSchema), 'the system "yard"'))
const only = (...given: Parameters<typeof rows>) => rows(...given).rows

describe('the columns', () => {
  test('by the titles of the first line, whose signs that no field can have are "_"', () => {
    expect(only('Order No,town\r\n1,Köln\r\n2,Bonn\r\n')).toEqual([{ Order_No: '1', town: 'Köln' }, { Order_No: '2', town: 'Bonn' }])
    // only what the package names, in whatever order it stands there
    expect(only('b;a;c\n1;2;3', { separator: ';' }, { a: TEXT, c: TEXT })).toEqual([{ a: '2', c: '3' }])
  })
  test('by the titles that the package names, with other spaces between the words too', () => {
    expect(only('Preis\u00a0(EUR) ;  Tag\n5;Mo', { separator: ';', columns: { price: 'Preis (EUR)', day: 'Tag' } })).toEqual([{ price: '5', day: 'Mo' }])
    expect(only('a,b\n1,2', { columns: { x: 'a', y: 'a' } })).toEqual([{ x: '1', y: '1' }])
  })
  test('by their order, when the first line is a row', () => {
    expect(only('1\tKöln\t3\n2\tBonn', { separator: 'tab', columns: ['no', 'town', 'pieces'] })).toEqual([{ no: '1', town: 'Köln', pieces: '3' }, { no: '2', town: 'Bonn' }])
    expect(only('1|x|3', { separator: '|', columns: ['no', 'unused', 'pieces'] }, { no: TEXT, pieces: { type: 'integer' } })).toEqual([{ no: '1', pieces: 3 }])
  })
  test('the mark of a character set and the line for a spreadsheet program are no title', () => {
    expect(only('\ufeffa,b\n1,2')).toEqual([{ a: '1', b: '2' }])
    expect(only('\ufeffsep=;\r\na;b\r\n1;2', { separator: ';' })).toEqual([{ a: '1', b: '2' }])
  })
  test('with a name that every object has already', () => {
    const [row] = only('__proto__,constructor\n1,2')
    expect(Object.entries(row!)).toEqual([['__proto__', '1'], ['constructor', '2']])
  })
})

describe('the cells', () => {
  test('in quotes, with everything that would end them, and empty lines between the rows', () => {
    expect(only('a,b\r\n"x, ""y""\r\nz",2\r\n\r\n3,"4"\r\n')).toEqual([{ a: 'x, "y"\r\nz', b: '2' }, { a: '3', b: '4' }])
  })
  test('without anything in them: a text is empty, and everything else is not there', () => {
    expect(only('a,b,c,d\n,,,\n1,2,3,true', {}, { a: TEXT, b: AMOUNT, c: { type: 'integer' }, d: { type: 'boolean' } })).toEqual([{ a: '' }, { a: '1', b: '2', c: 3, d: true }])
    expect(only('a,b\n1', {}, { a: TEXT, b: { ...AMOUNT, nullable: true } })).toEqual([{ a: '1' }])
    expect(only('a,b\n1,', {}, { a: TEXT, b: { ...AMOUNT, nullable: true } })).toEqual([{ a: '1', b: null }])
  })
  const amounts: Array<['.' | ',', string, unknown]> = [
    [',', '1.234,50', '1234.50'], [',', '1234,5', '1234.5'], [',', '-1.234.567,89', '-1234567.89'], [',', '12,50-', '-12.50'], [',', '1 234,50', '1234.50'], [',', '1\u202f234,50', '1234.50'], [',', '7', '7'], [',', '+3,00', '3.00'], [',', ',5', '0.5'],
    ['.', '1,234.50', '1234.50'], ['.', "1'234.50", '1234.50'], ['.', '1234.50', '1234.50'], ['.', '0.10', '0.10'],
    // what is no such number stays, and then it does not fit
    [',', '1.5', '"1.5"'], [',', '1.23,4', '1.23,4'], ['.', '1,5', '1,5'], ['.', '1.234,50', '1.234,50'], ['.', '1,23,456', '1,23,456'], [',', '-5-', '-5-'], ['.', '12 €', '12 €'], ['.', 'n/a', 'n/a'], ['.', '1,234\u00a0567', '1,234\u00a0567'],
  ]
  test.each(amounts)('an amount with "%s" in front of the cents: %s', (decimal_sign, cell, value) => {
    expect(only(`a;b\n${cell};x`, { separator: ';', decimal_sign }, { a: AMOUNT })).toEqual([{ a: value }] as never)
    // the same signs in a text are only a text
    expect(only(`a;b\n${cell};x`, { separator: ';', decimal_sign }, { a: TEXT })).toEqual([{ a: cell }])
  })
  test('a whole number has no cents', () => {
    const whole = (cell: string, decimal_sign: '.' | ',') => only(`a;b\n${cell};`, { separator: ';', decimal_sign }, { a: { type: 'integer' } })[0]!.a
    expect([whole('1.234', ','), whole('1,234', '.'), whole('7,00', ','), whole('12', '.')]).toEqual([1234, 1234, 7, 12])
    expect([typeof whole('1.234', '.'), typeof whole('7,5', ','), typeof whole('1.5', ',')]).toEqual(['string', 'string', 'string'])
  })
})

describe('the limit', () => {
  const lines = (count: number) => `a\n${Array.from({ length: count }, (_, index) => `${index}\n`).join('')}`
  test('exactly so many are all, and one more is left out and said', () => {
    expect(rows(lines(3), { limit: 3 })).toMatchObject({ rows: [{ a: '0' }, { a: '1' }, { a: '2' }], more: false })
    expect(rows(`${lines(3)}\n\n`, { limit: 3 }).more).toBe(false)
    expect(rows(lines(4), { limit: 3 })).toMatchObject({ rows: [{ a: '0' }, { a: '1' }, { a: '2' }], more: true })
  })
  test('what is wrong behind it is nobody\'s business', () => {
    expect(rows(`${lines(3)}"open`, { limit: 3 })).toMatchObject({ more: true })
    expect(() => rows(`${lines(3)}"open`, { limit: 4 })).toThrow('a cell begins with " and does not end')
  })
  test('nothing at all, or only titles, are no rows', () => {
    expect([only(''), only('\r\n'), only('a,b\n'), only('', { columns: ['a'] })]).toEqual([[], [], [], []])
  })
})

describe('no answer', () => {
  const said = (...given: Parameters<typeof rows>) => {
    try {
      return rows(...given)
    } catch (error) {
      return { kind: (error as { kind: string }).kind, message: (error as Error).message.replace('The answer of the system "yard" is not the table that the package names: ', '') }
    }
  }
  test('a column that is not there, or is there twice. The message names only what the package wrote', () => {
    expect(said('Secret title,b\n1,2', { columns: { price: 'Price' } })).toEqual({ kind: 'unusable', message: 'it has no column "Price".' })
    expect(said('Price,Price\n1,2', { columns: { price: 'Price' } })).toEqual({ kind: 'unusable', message: 'more than one column is called "Price".' })
    expect(said('a b,a-b\n1,2', {}, { a_b: TEXT })).toEqual({ kind: 'unusable', message: 'more than one column is called "a_b".' })
    // nobody asks for it
    expect(only('a,x,x\n1,2,3', {}, { a: TEXT })).toEqual([{ a: '1' }])
  })
  test('a row with more values than columns: a comma in an amount has moved all of them', () => {
    expect(said('no,price,town\n1,2,50,Köln')).toEqual({ kind: 'unusable', message: 'the row in line 2 has 4 values for 3 columns.' })
    expect(said('x\ny,z')).toEqual({ kind: 'unusable', message: 'the row in line 2 has 2 values for 1 column.' })
    // some programs end each line with one
    expect(only('a,b\n1,2,, \n')).toEqual([{ a: '1', b: '2' }])
  })
  test('quotes that do not end, and something behind them', () => {
    expect(said('a\n"x')).toEqual({ kind: 'unusable', message: 'in line 2 a cell begins with " and does not end.' })
    expect(said('a\n"x"y')).toEqual({ kind: 'unusable', message: 'in line 2 something stands behind the " that ends a cell.' })
  })
})
