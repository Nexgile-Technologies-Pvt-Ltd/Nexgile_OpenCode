/** Values of a database as JSON, and rows as the output of a read. */
import { describe, expect, test } from 'bun:test'
import type { Json, JsonObject } from '../../../contracts/index.ts'
import type { RawAnswer } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import { shapeRows } from '../rows.ts'
import { outputSchemaOf } from '../../output.ts'
import { exactJson, numberText, timeForColumn, toJson, type ColumnKind } from '../values.ts'

const UTC = { name: 'UTC' }
const value = (text: string, kind: ColumnKind, zone = 'UTC') => {
  const read = toJson(text, kind, { name: zone })
  return 'value' in read ? read.value : { lost: read.lost }
}

describe('one value', () => {
  test('a number keeps every digit', () => {
    expect(['0', '-7', '9007199254740991', '9007199254740992', '-9223372036854775808'].map((text) => value(text, 'integer'))).toEqual([0, -7, 9007199254740991, '9007199254740992', '-9223372036854775808'])
    expect(['0.10', '-0.5', '123456789012345678901234567890.12', '1.500000', '1.50000000', '0.123456789'].map((text) => value(text, 'decimal'))).toEqual(['0.10', '-0.5', '123456789012345678901234567890.12', '1.500000', '1.500000', '0.123456789'])
    expect(['NaN', 'Infinity', '-Infinity'].flatMap((text) => [value(text, 'decimal'), value(text, 'float')])).toEqual(Array(6).fill({ lost: 'no_number' }))
    expect(['0.1', '1.5e-7', '-1.5e-07', '1e+20', '1.25e21', '1e22', '0', '1e-6'].map((text) => value(text, 'float'))).toEqual(['0.1', '0.00000015', '-0.00000015', '100000000000000000000', '1250000000000000000000', '10000000000000000000000', '0', '0.000001'])
  })

  test('a time is one moment, in each year and each zone', () => {
    expect(value('2027-07-01 12:00:00', 'local_moment', 'Europe/Berlin')).toBe('2027-07-01T10:00:00Z')
    expect(value('2027-01-01T12:00:00.1234567', 'local_moment', 'America/New_York')).toBe('2027-01-01T17:00:00.1234567Z')
    expect(value('2027-07-01 12:00:00+05:30', 'moment')).toBe('2027-07-01T06:30:00Z')
    expect(value('2027-07-01 12:00:00-0330', 'moment')).toBe('2027-07-01T15:30:00Z')
    expect(value('1890-06-01 12:00:00', 'local_moment', 'Europe/Berlin')).toBe('1890-06-01T11:06:32Z')
    expect(value('0099-06-01 12:00:00', 'local_moment')).toBe('0099-06-01T12:00:00Z')
    // the day before and the day after a change of the clock
    expect(value('2027-03-27 23:59:59', 'local_moment', 'Europe/Berlin')).toBe('2027-03-27T22:59:59Z')
    expect(value('2027-03-28 03:00:00', 'local_moment', 'Europe/Berlin')).toBe('2027-03-28T01:00:00Z')
    expect(value('2027-10-31 03:00:00', 'local_moment', 'Europe/Berlin')).toBe('2027-10-31T02:00:00Z')
    expect(value('2027-10-31 01:59:59', 'local_moment', 'Europe/Berlin')).toBe('2027-10-30T23:59:59Z')
    for (const text of ['infinity', '-infinity', '0044-03-15 12:00:00 BC', '12000-01-01 00:00:00', '2027-13-01 00:00:00', '', '0001-01-01 00:00:00+01']) expect({ text, value: value(text, 'moment') }).toEqual({ text, value: { lost: 'no_day' } })
  })

  test('a time in a question takes the form of its column', () => {
    expect(timeForColumn('2027-07-01T10:00:00Z', 'local_moment', 'Europe/Berlin')).toBe('2027-07-01T12:00:00')
    expect(timeForColumn('2027-07-01T23:30:00.25-02:00', 'local_moment', 'Europe/Berlin')).toBe('2027-07-02T03:30:00.25')
    expect(timeForColumn('2027-07-01T10:00:00', 'local_moment', 'Europe/Berlin')).toBe('2027-07-01T10:00:00')
    expect(timeForColumn('2027-07-01', 'local_moment', 'Europe/Berlin')).toBe('2027-07-01T00:00:00')
    expect(timeForColumn('2027-07-01', 'moment', 'Europe/Berlin')).toBe('2027-06-30T22:00:00Z')
    expect(timeForColumn('2027-07-01T10:00:00', 'moment', 'Europe/Berlin')).toBe('2027-07-01T08:00:00Z')
    expect(timeForColumn('2027-07-01T10:00:00+02:00', 'moment', 'America/New_York')).toBe('2027-07-01T08:00:00Z')
    expect(timeForColumn('2027-07-01', 'date', 'Europe/Berlin')).toBe('2027-07-01')
    for (const value of ['2027-07-01T10:00:00Z', '2027-02-30', '31.03.2027', '', 'infinity', '2027-7-1']) expect({ value, is: timeForColumn(value, 'date', 'UTC') }).toEqual({ value, is: null })
    for (const value of ['2027-02-30', '2027-07-01T25:00:00Z', '2027', 'now', '2027-07-01T10:00Z ']) expect({ value, is: timeForColumn(value, 'moment', 'UTC') }).toEqual({ value, is: null })
  })

  test('a number in a question has every digit and no exponent', () => {
    expect([0, -0.5, 1e21, 1.5e-7, '120.00', '-7', '9'.repeat(38)].map(numberText)).toEqual(['0', '-0.5', '1000000000000000000000', '0.00000015', '120.00', '-7', '9'.repeat(38)])
    expect(['', '1e3', '1,5', ' 1', '0x1', 'NaN', true, '9'.repeat(39), 1e300].map(numberText)).toEqual(Array(9).fill(null))
  })

  test('a time that the clock shows twice or never is told', () => {
    const unclear = (text: string, name: string) => {
      let count = 0
      toJson(text, 'local_moment', { name, onUnclear: () => count++ })
      return count
    }
    expect(['2027-10-31 01:59:59', '2027-10-31 02:00:00', '2027-10-31 02:59:59', '2027-10-31 03:00:00'].map((text) => unclear(text, 'Europe/Berlin'))).toEqual([0, 1, 1, 0])
    expect(['2027-03-28 01:59:59', '2027-03-28 02:00:00', '2027-03-28 02:59:59', '2027-03-28 03:00:00'].map((text) => unclear(text, 'Europe/Berlin'))).toEqual([0, 1, 1, 0])
    expect(['2027-11-07 01:30:00', '2027-11-07 02:30:00'].map((text) => unclear(text, 'America/New_York'))).toEqual([1, 0])
    expect(unclear('2027-10-31 02:30:00', 'UTC')).toBe(0)
  })

  test('numbers in JSON keep their digits too', () => {
    expect(exactJson('[1, -0, 1.0, 12.30, 1e3, 1E-7, 9007199254740993, 1e400, "1.0", null, true]')).toEqual([1, -0, '1.0', '12.30', '1000', '0.0000001', '9007199254740993', '1e400', '1.0', null, true])
  })

  test('a list that cannot be read is said', () => {
    expect(value('{1,2,NULL}', { list: 'integer' })).toEqual([1, 2, null])
    expect(value('{NaN}', { list: 'decimal' })).toEqual({ lost: 'no_number' })
    expect(value('something', { list: 'text' })).toEqual({ lost: 'unreadable' })
    // an end that is missing does not run for ever
    expect(value('{"a', { list: 'text' })).toEqual(['a'])
    expect(value('{{1,2', { list: 'integer' })).toEqual([[1, 2]])
  })
})

describe('rows', () => {
  const answer = (names: Array<[string, ColumnKind]>, ...rows: Array<Array<string | null>>): RawAnswer => ({ columns: names.map(([name, kind]) => ({ name, kind })), rows, more: false, behindSeconds: null })
  const shape = (raw: RawAnswer, schema: JsonObject | null) => shapeRows(raw, outputSchemaOf(schema), { name: UTC.name, isGiven: true })
  const codeOf = (work: () => unknown): string => {
    try {
      return JSON.stringify(work())
    } catch (error) {
      return error instanceof SqlFailure ? `${error.code}: ${error.message}` : String(error)
    }
  }
  const text = { type: 'string' }
  const list = (properties: JsonObject, required?: string[]): JsonObject => ({ type: 'array', items: { type: 'object', properties, ...(required && { required }) } })

  test('a row, a list, one value and a list of values', () => {
    const raw = answer([['id', 'text'], ['n', 'integer']], ['a', '1'])
    expect(shape(raw, null).output).toEqual([{ id: 'a', n: 1 }])
    expect(shape(raw, list({ id: text })).output).toEqual([{ id: 'a' }])
    expect(shape(raw, { type: 'object', properties: { n: { type: 'integer' } } }).output).toEqual({ n: 1 })
    expect(shape(raw, text).output).toBe('a')
    expect(shape(raw, { type: 'array', items: text }).output).toEqual(['a'])
    expect(shape(answer([['id', 'text']]), text)).toEqual({ output: null, notes: ['Nothing was found.'] })
    expect(shape(answer([['id', 'text']]), { type: 'array', items: text }).output).toEqual([])
  })

  test('a field that nothing gives, and names in other letters', () => {
    const raw = answer([['orderid', 'text']], ['a'])
    expect(shape(raw, list({ orderId: text }, ['orderId'])).output).toEqual([{ orderId: 'a' }])
    expect(codeOf(() => shape(raw, list({ id: text }, ['id'])))).toStartWith('bad_answer: No column of this read gives the field "id"')
    // two fields that differ only in their letters are not guessed
    expect(codeOf(() => shape(raw, list({ orderId: text, orderID: text }, ['orderId'])))).toStartWith('bad_answer')
    expect(codeOf(() => shape(raw, list({ id: text }, ['id'])))).not.toContain('"a"')
  })

  test('columns without a name or with the same one', () => {
    expect(codeOf(() => shape(answer([['', 'text']], ['a']), null))).toStartWith('bad_query: A column of the query has no name.')
    expect(codeOf(() => shape(answer([['a', 'text'], ['a', 'text']], ['1', '2']), null))).toStartWith('bad_query: Two columns')
  })

  test('an empty value is left out where the output does not know it, and is said when the field is needed', () => {
    const raw = answer([['id', 'text']], [null])
    expect(shape(raw, list({ id: text })).output).toEqual([{}])
    expect(shape(raw, list({ id: { ...text, nullable: true } })).output).toEqual([{ id: null }])
    expect(codeOf(() => shape(raw, list({ id: text }, ['id'])))).toStartWith('bad_answer: The answer does not fit the output of this read, at [0]')
  })

  test('what is lost is said once for a column, with the number of rows', () => {
    const raw = answer([['x', 'decimal']], ['NaN'], ['1.5'], ['NaN'], ['NaN'])
    expect(shape(raw, null)).toEqual({ output: [{ x: null }, { x: '1.5' }, { x: null }, { x: null }], notes: ['In 3 rows "x" is no number (NaN or infinity). It is left out there.'] })
  })

  test('nothing in a message is a value of the database', () => {
    const said = codeOf(() => shape(answer([['n', 'text']], ['secret-4711']), list({ n: { type: 'integer' } })))
    expect(said).toStartWith('bad_answer')
    expect(said).not.toContain('4711')
  })

  test('a schema that is none is a mistake of our code', () => {
    expect(() => outputSchemaOf({ type: 'number' } as JsonObject)).toThrow(TypeError)
    const parsed: Json = null
    expect(outputSchemaOf(parsed)).toBeNull()
  })
})
