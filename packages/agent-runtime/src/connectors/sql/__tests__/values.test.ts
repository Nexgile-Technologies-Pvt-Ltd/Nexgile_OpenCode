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
    // written with 16 digits the largest one stands over what a number can be
    expect(['1.797693134862316e+308', '-1.797693134862316e+308'].map((text) => value(text, 'float'))).toEqual(['1.7976931348623157e+308', '-1.7976931348623157e+308'])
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
    expect([0, -0.5, 1e21, 1.5e-7, '120.00', '-7', '9'.repeat(38)].map((value) => numberText(value))).toEqual(['0', '-0.5', '1000000000000000000000', '0.00000015', '120.00', '-7', '9'.repeat(38)])
    expect([numberText('9'.repeat(39)), numberText('9'.repeat(65), 65), numberText('9'.repeat(66), 65)]).toEqual([null, '9'.repeat(65), null])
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

  test('an amount with a sign of money, and a text with spaces behind it', () => {
    for (const [text, read] of [['$1,234,567.50', '1234567.50'], ['-$3.00', '-3.00'], ['$0.00', '0.00']] as const) expect(value(text, 'money')).toBe(read)
    expect(value('{$1.50,"$1,234.50"}', { list: 'money' })).toEqual(['1.50', '1234.50'])
    // the spaces are what the database fills up with. A line that ends the value belongs to it
    expect(['a   ', ' a ', 'a\n  ', '   '].map((text) => value(text, 'padded'))).toEqual(['a', ' a', 'a\n', ''])
  })

  test('JSON as a text is what the database writes, and a text in it loses only its quotes', () => {
    for (const [text, read] of [['{"a":  1.10}', '{"a":  1.10}'], ['[]', '[]'], ['true', 'true'], ['12345678901234567890', '12345678901234567890'], ['"x \\"y\\" 🧾"', 'x "y" 🧾'], ['""', ''], ['null', null]] as const) expect(value(text, 'json_text')).toBe(read)
  })

  test('a column of JSON that holds something else is said, and the rest of the answer is there', () => {
    for (const kind of ['json', 'json_text'] as const) expect(value('{"a": ', kind)).toEqual({ lost: 'unreadable' })
  })

  test('24:00 is no time of a clock, and stays as a text', () => {
    expect([value('24:00:00', 'clock'), value('23:59:59.999999', 'clock'), value('24:00:00', 'time')]).toEqual([{ lost: 'no_time' }, '23:59:59.999999', '24:00:00'])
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

  test('a value that is a choice for the database, and is written in another way', () => {
    const state = { type: 'string', enum: ['open', 'paid'] }
    const raw = answer([['state', 'text'], ['note', 'text']], ['OPEN', 'Paid'], ['open', 'x'], ['Paid', 'x'])
    const note = (rows: string) => `In ${rows} "state" is written in another way than in the choices of the output. For the database it is the same value, and it is given as the choice.`
    // each letter counts as long as the database does not say otherwise
    expect(codeOf(() => shape(raw, list({ state })))).toContain('bad_answer')
    for (const column of raw.columns) column.compared = (one) => one.toLowerCase()
    expect(shape(raw, list({ state, note: text }))).toEqual({ output: [{ state: 'open', note: 'Paid' }, { state: 'open', note: 'x' }, { state: 'paid', note: 'x' }], notes: [note('2 rows')] })
    expect(shape(raw, { type: 'array', items: state })).toEqual({ output: ['open', 'open', 'paid'], notes: [note('2 rows')] })
    // a choice with the same letters is the one that is meant, and what is none for the database either stays refused
    expect(shape(raw, list({ state: { ...state, enum: ['open', 'OPEN', 'Paid'] } }))).toEqual({ output: [{ state: 'OPEN' }, { state: 'open' }, { state: 'Paid' }], notes: [] })
    expect(codeOf(() => shape(raw, list({ state: { ...state, enum: ['open'] } })))).toContain('at [2].state')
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

  test('a JSON column is a text, a group or a list, as the package says', () => {
    const raw = answer([['x', 'json']], ['{"a": 1.50}'])
    const x = (schema: JsonObject) => (shape(raw, list({ x: schema })).output as [{ x: Json }])[0].x
    expect(x(text)).toBe('{"a": 1.50}')
    expect(x({ type: 'object', properties: { a: { type: 'string', format: 'decimal' } } })).toEqual({ a: '1.50' })
    expect(shape(answer([['x', { list: 'json' }]], ['{"{\\"a\\": 1}",NULL}']), list({ x: { type: 'array', items: { ...text, nullable: true } } })).output).toEqual([{ x: ['{"a": 1}', null] }])
    // null of JSON is no value, like null of the column
    expect(shape(answer([['x', 'json']], ['null']), list({ x: text })).output).toEqual([{}])
  })

  test('24:00 is left out where the package wants a time, and stays where it wants a text', () => {
    const raw = answer([['x', 'time'], ['y', { list: 'time' }]], ['24:00:00', '{08:00:00,24:00:00}'])
    const time = { type: 'string', format: 'time' }
    expect(shape(raw, list({ x: text, y: { type: 'array', items: text } }))).toEqual({ output: [{ x: '24:00:00', y: ['08:00:00', '24:00:00'] }], notes: [] })
    expect(shape(raw, list({ x: time, y: { type: 'array', items: time } }))).toEqual({ output: [{}], notes: [expect.stringContaining('In one row "x" is 24:00'), expect.stringContaining('In one row "y" is 24:00')] })
  })

  test('a measured number is rounded for an amount alone, and each column says it once', () => {
    const raw = answer([['x', 'float'], ['y', 'decimal'], ['z', { list: 'float' }]], ['0.30000000000000004', '1.5', '{1.23456789,2}'], ['0.1', '2', '{1}'], ['3.33333333', '3', '{}'])
    const amount = { type: 'string', format: 'decimal' }
    expect(shape(raw, list({ x: amount, y: amount, z: { type: 'array', items: amount } }))).toEqual({
      output: [{ x: '0.3', y: '1.5', z: ['1.234568', '2'] }, { x: '0.1', y: '2', z: ['1'] }, { x: '3.333333', y: '3', z: [] }],
      notes: [expect.stringMatching(/^In 2 rows "x" has more digits .* it is rounded to six\.$/), expect.stringMatching(/^In one row "z" /)],
    })
    expect(shape(raw, list({ x: text, z: { type: 'array', items: text } }))).toEqual({ output: [{ x: '0.30000000000000004', z: ['1.23456789', '2'] }, { x: '0.1', z: ['1'] }, { x: '3.33333333', z: [] }], notes: [] })
    // an exact number is never rounded
    expect(codeOf(() => shape(answer([['y', 'decimal']], ['1.23456789']), list({ y: amount })))).toBe('bad_answer: The answer does not fit the output of this read, at [0].y: This number has more digits than an amount can have, which are at most 18 before the point and 6 behind it. Round it in a query, or leave "format: decimal" out: then it is a text with every digit.')
  })

  test('a number with too many digits says what helps, and every other problem keeps its words', () => {
    const said = (kind: ColumnKind, value: string, schema: JsonObject) => codeOf(() => shape(answer([['n', kind]], [value]), list({ n: schema }))).replace(/^.*at \[0\]\.n: /, '')
    expect(said('integer', '9007199254740993', { type: 'integer' })).toStartWith('This whole number has more digits than JSON can hold.')
    expect(said('integer', '9007199254740993', { type: 'boolean' })).toBe('Here has to be true or false, not a text.')
    for (const number of ['5.5', '1.23456789']) expect(said('decimal', number, { type: 'integer' })).toBe('Here has to be a whole number, not a text.')
    expect(said('decimal', '5.5', { type: 'string', format: 'decimal', maximum: '5' })).toBe('This is more than 5.')
    expect(said('text', 'x', { type: 'string', format: 'decimal' })).toStartWith('Write a decimal number')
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
