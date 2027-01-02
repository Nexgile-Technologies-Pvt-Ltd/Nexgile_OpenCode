/** What goes to the Runtime of a table that somebody has given, and how many runs would begin. */
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { describe, expect, test } from 'bun:test'
import { beginsOf, fieldsToSend, formFields, hiddenIn, type Line, linesOf, nameOfFile, onlyThese, placeOf, type Sheet, titleOf, unusedColumns } from '../table.ts'

const TEXT = { type: 'string' } as const
const ORDER: ObjectData = {
  type: 'object', required: ['order', 'customer'],
  properties: {
    order: { ...TEXT, title: 'Order' }, pieces: { type: 'integer' }, tags: { type: 'array', items: TEXT }, amount: { type: 'string', format: 'decimal' },
    customer: { type: 'object', title: 'Customer', required: ['id', 'address'], properties: { id: TEXT, country: { ...TEXT, title: 'Country' }, address: { type: 'object', required: [], properties: { city: TEXT, street: TEXT } } } },
  },
}
const line = (number: number, cells: Line['cells'], isHidden = false): Line => ({ line: number, cells, isHidden }) as Line
const sheet = (lines: Line[]): Sheet => ({ name: 'May', columns: ['Order', 'Pieces', 'Remark'], lines }) as unknown as Sheet

describe('the lines that go', () => {
  const may = sheet([line(2, ['R-1', '1', '']), line(3, ['R-2', '2', ''], true), line(5, ['R-3'])])

  test('a line that nobody sees in the spreadsheet stays out until somebody wants it', () => {
    expect(hiddenIn(may)).toBe(1)
    expect(linesOf(may, { withHidden: false, repairs: new Map() }).map((one) => one.line)).toEqual([2, 5])
    expect(linesOf(may, { withHidden: true, repairs: new Map() }).map((one) => one.line)).toEqual([2, 3, 5])
  })

  test('what somebody has put right stands at its line and column, also where the line was shorter and where the cell is empty now', () => {
    const [first, last] = linesOf(may, { withHidden: false, repairs: new Map([[placeOf(5, 1), '4'], [placeOf(2, 0), ''], [placeOf(4, 0), 'of no line']]) })
    expect(first!.cells).toEqual(['', '1', ''])
    expect(last!.cells).toEqual(['R-3', '4', ''])
    // the table itself stays as it is, so that the repair can be taken back
    expect(may.lines[2]!.cells).toEqual(['R-3'])
  })
})

describe('what is the same for every line', () => {
  test('the form with some of its fields alone keeps the groups around them, and asks for nothing else', () => {
    expect(onlyThese(ORDER, ['pieces', 'customer.address.city'])).toEqual({
      type: 'object', required: ['customer'],
      properties: {
        pieces: { type: 'integer' },
        customer: { type: 'object', title: 'Customer', required: ['address'], properties: { address: { type: 'object', required: [], properties: { city: TEXT } } } },
      },
    })
    expect(onlyThese(ORDER, [])).toEqual({ type: 'object', required: [], properties: {} })
  })

  test('a column goes by its name, a value as its kind, and what nobody has written is missing', () => {
    const taken = { order: { column: 'Order' }, pieces: 'always', 'customer.country': 'always', 'customer.id': 'always', tags: 'always' } as const
    expect(fieldsToSend(ORDER, taken, { pieces: '3', customer: { country: 'NL' } })).toEqual({
      fields: { order: { column: 'Order' }, pieces: { always: 3 }, 'customer.country': { always: 'NL' } }, missing: ['customer.id', 'tags'], unclear: [],
    })
  })

  test('a number that can be read in two ways is asked about, and is not missing', () => {
    expect(fieldsToSend(ORDER, { amount: 'always' }, { amount: '1.234' })).toEqual({ fields: {}, missing: [], unclear: ['amount'] })
  })
})

test('a field has the names of the groups around it, and its own word where the form gives it no name', () => {
  const fields = formFields(ORDER)
  expect(['order', 'customer.country'].map((id) => titleOf(fields, id))).toEqual(['Order', 'Customer, Country'])
  expect(titleOf(fields, 'gone.field')).toBe('gone, field')
})

test('a case that is there twice has one run, and one that has its run already gets no other', () => {
  expect(beginsOf({ fits: 10, there: [], twice: [] })).toBe(10)
  expect(beginsOf({ fits: 10, there: [2, 3], twice: [[4, 5, 6]] })).toBe(6)
  // there twice, and with its run already: none of the two begins one
  expect(beginsOf({ fits: 2, there: [2, 3], twice: [[2, 3]] })).toBe(0)
})

test('the columns out of which nothing goes into the runs are named', () => {
  expect(unusedColumns(['Order', 'Pieces', 'Remark'], { order: { column: 'Order' }, pieces: 'always' })).toEqual(['Pieces', 'Remark'])
})

test('a list is called like its file, without the ending', () => {
  expect(['Orders of May.xlsx', 'a.b.CSV', 'Orders', '.csv', 'v1.2026 May'].map(nameOfFile)).toEqual(['Orders of May', 'a.b', 'Orders', '', 'v1.2026 May'])
})
