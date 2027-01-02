/** Inputs of a workflow out of the lines of a table (#2215; docs/agents/start-lists.md). */
import { describe, expect, test } from 'bun:test'
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import type { StartCell } from '../../documents/index.ts'
import { checkFields, fieldsOfTable, inputsOf, proposeFields, type TakenFields, valueOf, writingOf } from '../lines.ts'

const FORM = {
  type: 'object', required: ['order_id', 'amount'], additionalProperties: false,
  properties: {
    order_id: { type: 'string', title: 'Number of the order' },
    amount: { type: 'string', format: 'decimal', currency: 'EUR', title: 'Betrag' },
    day: { type: 'string', format: 'date', title: 'Day' },
    at: { type: 'string', format: 'date-time', title: 'Moment' },
    pieces: { type: 'integer', title: 'Pieces' },
    express: { type: 'boolean', title: 'Express' },
    reason: { type: 'string', enum: ['damaged', 'late', 'other'], title: 'Reason' },
    tags: { type: 'array', items: { type: 'string' }, title: 'Tags' },
    note: { type: 'string', title: 'Note' },
    receipt: { type: 'string', format: 'file', title: 'Receipt' },
    items: { type: 'array', items: { type: 'object', properties: { sku: { type: 'string' } } }, title: 'Items' },
    customer: { type: 'object', required: ['country'], properties: { name: { type: 'string', title: 'Name' }, country: { type: 'string', title: 'Country' } }, title: 'Customer' },
  },
} as unknown as ObjectData
const FIELDS = fieldsOfTable(FORM)
const DE = { decimal: ',', days: 'dmy' } as const
const EN = { decimal: '.', days: 'mdy' } as const
const of = (name: string): DataSchema => (FORM.properties as Record<string, DataSchema>)[name]!
const read = (cell: StartCell, name: string, writing: typeof DE | typeof EN = DE, timeZone = 'Europe/Berlin') => valueOf(cell, of(name), { writing, timeZone })

describe('which column fills which field', () => {
  test('the one that is called like it: by its name, by its title, without what says the unit', () => {
    expect(proposeFields(FIELDS, ['Order ID', 'BETRAG (EUR)', 'Day', 'Customer: Country', 'Something', 'pieces'])).toEqual({ order_id: { column: 'Order ID' }, amount: { column: 'BETRAG (EUR)' }, day: { column: 'Day' }, pieces: { column: 'pieces' }, 'customer.country': { column: 'Customer: Country' } })
    expect(proposeFields(FIELDS, ['Number of the Order', 'Betrag in EUR', 'Country'])).toEqual({ order_id: { column: 'Number of the Order' }, amount: { column: 'Betrag in EUR' }, 'customer.country': { column: 'Country' } })
  })
  test('each column fills one field, and nothing fills a file or rows', () => {
    expect(proposeFields(FIELDS, ['Receipt', 'Items', 'amount', 'Betrag'])).toEqual({ amount: { column: 'amount' } })
  })
  test('a sign alone, or nothing, is no name', () => {
    expect(proposeFields(FIELDS, ['', '#', 'A', 'B'])).toEqual({})
  })
  test('what does not go together is said by its field', () => {
    expect(checkFields(FIELDS, ['A', 'B'], { order_id: { column: 'A' }, amount: { column: 'Z' }, nothing: { always: 'x' }, receipt: { column: 'B' }, items: { column: 'B' }, day: { always: '2027-01-02' } })).toEqual([
      { field: 'amount', why: 'no_such_column' }, { field: 'nothing', why: 'no_such_field' }, { field: 'receipt', why: 'is_file' }, { field: 'items', why: 'has_rows' },
      // needed only where somebody gives the group
    ].concat(FIELDS.some(({ id, required }) => id === 'customer.country' && required) ? [{ field: 'customer.country', why: 'missing' }] : []) as never)
    expect(checkFields(FIELDS, ['A'], {}).filter(({ why }) => why === 'missing').map(({ field }) => field)).toEqual(expect.arrayContaining(['order_id', 'amount']))
  })
})

describe('what a cell means', () => {
  test('an amount, as the person writes it or as the spreadsheet has it', () => {
    expect(read('1.234,50', 'amount')).toEqual({ value: '1234.50' })
    expect(read('1,234.50', 'amount', EN)).toEqual({ value: '1234.50' })
    expect(read('1.234,50 €', 'amount')).toEqual({ value: '1234.50' })
    // whatever it shows: the file has the number
    expect(read({ shown: '1,235 €', is: '1234.5' }, 'amount')).toEqual({ value: '1234.5' })
    expect(read('12 USD', 'amount')).toEqual({ code: 'other_currency' })
    expect(read('a lot', 'amount')).toEqual({ code: 'not_a_number' })
    expect(read({ shown: '31.12.', is: '2026-12-31' }, 'amount')).toEqual({ code: 'not_a_number' })
  })
  test('a whole number', () => {
    expect(read('12', 'pieces')).toEqual({ value: 12 })
    expect(read({ shown: '1.200', is: '1200' }, 'pieces')).toEqual({ value: 1200 })
    expect(read('1,5', 'pieces')).toEqual({ code: 'not_whole' })
    expect(read({ shown: '2', is: '1.5' }, 'pieces')).toEqual({ code: 'not_whole' })
  })
  test('a day', () => {
    expect(read('31.12.2026', 'day')).toEqual({ value: '2026-12-31' })
    expect(read('12/31/2026', 'day', EN)).toEqual({ value: '2026-12-31' })
    expect(read('2026-12-31', 'day')).toEqual({ value: '2026-12-31' })
    expect(read({ shown: '31.12.', is: '2026-12-31' }, 'day', EN)).toEqual({ value: '2026-12-31' })
    expect(read('30.02.2026', 'day')).toEqual({ code: 'not_a_day' })
    expect(read('46387', 'day')).toEqual({ code: 'not_a_day' })
  })
  test('a moment without a zone is one by the clock of the workflow, also in the nights on which it changes', () => {
    expect(read('31.12.2026 14:30', 'at')).toEqual({ value: '2026-12-31T14:30:00+01:00' })
    expect(read({ shown: '01.07.2026 14:30', is: '2026-07-01T14:30:00' }, 'at', EN)).toEqual({ value: '2026-07-01T14:30:00+02:00' })
    expect(read('2026-07-01T12:30:00Z', 'at')).toEqual({ value: '2026-07-01T12:30:00Z' })
    expect(read('28.03.2027 02:30', 'at')).toEqual({ code: 'not_a_moment' })
    expect(read('28.03.2027 02:30', 'at', DE, 'UTC')).toEqual({ value: '2027-03-28T02:30:00Z' })
  })
  test('yes or no, and one of some words', () => {
    expect([read('Ja', 'express'), read('x', 'express'), read('FALSE', 'express'), read('perhaps', 'express')]).toEqual([{ value: true }, { value: true }, { value: false }, { code: 'not_yes_no' }])
    expect([read('Damaged ', 'reason'), read('broken', 'reason')]).toEqual([{ value: 'damaged' }, { code: 'not_an_option' }])
  })
  test('a text as it is shown, unless its digits are lost', () => {
    expect(read({ shown: '00815', is: '815' }, 'order_id')).toEqual({ value: '00815' })
    expect(read(' a  b ', 'note')).toEqual({ value: ' a  b' })
    expect(read('', 'note')).toEqual({ value: undefined })
    // Excel has made 4.01234E+15 of a number with 16 digits, or has kept 15 of them
    expect(read({ shown: '1.23457E+19', is: '12345678901234600000' }, 'order_id')).toEqual({ code: 'digits_lost' })
  })
  test('a formula that nobody has worked out and an error are no text', () => {
    expect([read('=…', 'note'), read('#N/A', 'note'), read('#BEZUG!', 'order_id'), read('=1+1', 'amount')]).toEqual(Array.from({ length: 4 }, () => ({ code: 'formula' })))
  })
  test('a list: with semicolons, or each on a line, and a text with a comma is one', () => {
    expect([read('a; b ;c', 'tags'), read('a\nb', 'tags'), read('Miller, Jr.', 'tags'), read('["a","b"]', 'tags'), read('', 'tags')]).toEqual([{ value: ['a', 'b', 'c'] }, { value: ['a', 'b'] }, { value: ['Miller, Jr.'] }, { value: ['a', 'b'] }, { value: undefined }])
    const numbers: DataSchema = { type: 'array', items: { type: 'integer' } } as never
    expect(valueOf('1, 2,3', numbers, { writing: DE, timeZone: 'UTC' })).toEqual({ value: [1, 2, 3] })
    expect(valueOf('1, two', numbers, { writing: DE, timeZone: 'UTC' })).toEqual({ code: 'not_whole' })
  })
})

describe('how the table writes its numbers and days', () => {
  const taken: TakenFields = { amount: { column: 'Sum' }, day: { column: 'Day' } }
  const look = (...rows: StartCell[][]) => writingOf(['Sum', 'Day'], rows.map((cells, at) => ({ line: at + 2, cells })), FIELDS, taken)
  test('as the columns in use show it', () => {
    expect(look(['1.234,50', '31.12.2026'])).toEqual({ decimal: ',', days: 'dmy', isSure: { decimal: true, days: true } })
    expect(look(['1,234.50', '12/31/2026'])).toEqual({ decimal: '.', days: 'mdy', isSure: { decimal: true, days: true } })
  })
  test('1.234 and 03/04/2026 say nothing for sure, 03.04.2026 is a day in April, and numbers of a spreadsheet need no guess', () => {
    // what is proposed can at least be read: with the year in front, none of them would be a day
    expect(look(['1.234', '03/04/2026'])).toMatchObject({ days: 'dmy', isSure: { decimal: false, days: false } })
    expect(look([{ shown: '1', is: '1' }, '03.04.2026'])).toMatchObject({ days: 'dmy', isSure: { days: true } })
    expect(look([{ shown: '1.234', is: '1234' }, { shown: '3.4.', is: '2026-04-03' }]).isSure).toEqual({ decimal: true, days: true })
  })
})

test('the input of each line has what its cells say, its groups, and what is the same for every line', () => {
  const taken: TakenFields = { order_id: { column: 'Order' }, amount: { column: 'Sum' }, 'customer.country': { column: 'Land' }, reason: { always: 'late' } }
  const lines = [{ line: 2, cells: ['A-1', '1,50', 'DE'] }, { line: 3, cells: ['A-2', 'x', ''] }, { line: 5, cells: ['A-3', '2', 'AT'], isTooLong: true as const }]
  expect(inputsOf(FORM, { columns: ['Order', 'Sum', 'Land'], lines, taken, writing: DE, timeZone: 'UTC' })).toEqual([
    { line: 2, input: { order_id: 'A-1', amount: '1.50', customer: { country: 'DE' }, reason: 'late' }, problems: [] },
    { line: 3, input: { order_id: 'A-2', reason: 'late' }, problems: [{ field: 'amount', code: 'not_a_number' }] },
    { line: 5, input: { order_id: 'A-3', amount: '2', customer: { country: 'AT' }, reason: 'late' }, problems: [{ field: '', code: 'too_many_cells' }] },
  ])
})

test('a field whose name every object knows is a field like the others', () => {
  const odd = { type: 'object', properties: { toString: { type: 'string' }, constructor: { type: 'object', properties: { valueOf: { type: 'string' } } } } } as unknown as ObjectData
  const [made] = inputsOf(odd, { columns: ['a', 'b'], lines: [{ line: 2, cells: ['x', 'y'] }], taken: { toString: { column: 'a' }, 'constructor.valueOf': { column: 'b' } }, writing: DE, timeZone: 'UTC' })
  expect(JSON.stringify(made!.input)).toBe('{"toString":"x","constructor":{"valueOf":"y"}}')
})
