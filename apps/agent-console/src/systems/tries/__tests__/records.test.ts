import type { DataSchema } from '@nexgile/agent-spec/schema'
import { describe, expect, test } from 'bun:test'
import { shortList, tablesIn } from '../records.ts'
import { headOf, inputOfUndo } from '../words.ts'

const CELL = { type: 'object', properties: { cell: { type: 'string', title: 'Cell' }, before: { type: 'string' }, beforeKind: { type: 'string' }, now: { type: 'string' }, format: { type: 'string' } } } as const
const CHANGED = { type: 'object', properties: { sheet: { type: 'string', title: 'Sheet' }, cells: { type: 'array', title: 'Cells', items: CELL } } } as unknown as DataSchema
const cell = (name: string, before: string, now: string, beforeKind = 'number') => ({ now, cell: name, before, beforeKind })

describe('the tables of an answer', () => {
  test('entries with the same few values stand in columns, in the order of the schema, and what all have in common is said once', () => {
    const cells = [cell('B2', '4000', '4200'), cell('B3', '3900', '3950')]
    const { tables, rest } = tablesIn(CHANGED, { sheet: 'January', cells })
    expect(rest).toEqual({ sheet: 'January' })
    expect(tables).toEqual([{ title: 'Cells', schema: CELL as never, entries: cells, columns: ['cell', 'before', 'now'], same: ['beforeKind'] }])
  })
  test('what the schema names after a table stands below it, unless nothing would stand above: then all lines do', () => {
    const properties = { moved: { type: 'integer' }, cells: { type: 'array', items: CELL }, name: { type: 'string' }, goal: { type: 'string' } }
    const cells = [cell('B2', '1', '2')]
    const sprint = { type: 'object', properties } as unknown as DataSchema
    expect(tablesIn(sprint, { moved: 2, cells, name: 'Sprint 21', goal: null, more: true })).toMatchObject({ tables: [{ entries: cells }], rest: { moved: 2 }, after: { name: 'Sprint 21', goal: null, more: true } })
    expect(tablesIn(sprint, { cells, name: 'Sprint 21', goal: null })).toMatchObject({ rest: { name: 'Sprint 21', goal: null }, after: null })
    expect(tablesIn(sprint, { moved: 2, cells: [], name: 'Sprint 21' })).toEqual({ tables: [], rest: { moved: 2, cells: [], name: 'Sprint 21' }, after: null })
  })
  test('one that differs in it brings its column back, and one entry alone has nothing in common with others', () => {
    expect(tablesIn(CHANGED, { cells: [cell('B2', '1', '2'), cell('B3', '', '3', 'empty')] }).tables[0]).toMatchObject({ columns: ['cell', 'before', 'beforeKind', 'now'], same: [] })
    expect(tablesIn(CHANGED, { cells: [cell('B2', '1', '2')] })).toMatchObject({ tables: [{ columns: ['cell', 'before', 'beforeKind', 'now'], same: [] }], rest: null })
  })
  test('a value that one of them does not have is no common one, and a name that the schema does not know has a column too', () => {
    const { tables } = tablesIn(CHANGED, { cells: [cell('B2', '1', '2'), { ...cell('B3', '1', '2'), format: '0 %', more: true }] })
    expect(tables[0]).toMatchObject({ columns: ['cell', 'format', 'more'], same: ['before', 'beforeKind', 'now'] })
  })
  test('two entries that are the same in everything stay two lines', () => {
    expect(tablesIn(CHANGED, { cells: [cell('B2', '1', '2'), cell('B2', '1', '2')] }).tables[0]).toMatchObject({ columns: ['cell', 'before', 'beforeKind', 'now'], same: [] })
  })
  test('an answer that is a list is a table of its own', () => {
    const list = { type: 'array', items: CELL } as unknown as DataSchema
    expect(tablesIn(list, [cell('B2', '1', '2'), cell('B3', '3', '4')])).toMatchObject({ tables: [{ title: null, columns: ['cell', 'before', 'now'] }], rest: null })
  })
  test('a short list in an entry, such as the people of a group, stands in one cell', () => {
    const cells = [{ cell: 'Owners', before: [{ who: 'Mia', mail: 'mia@acme.test' }, { who: 'Finn', mail: null }] }, { cell: 'Guests', before: [] }, { cell: 'Desk', before: ['a', 2] }]
    expect(tablesIn(CHANGED, { cells }).tables[0]).toMatchObject({ columns: ['cell', 'before'], same: [] })
    expect(cells.map(({ before }) => shortList(before))).toEqual([[['Mia', 'mia@acme.test'], ['Finn']], [], [['a'], ['2']]])
    // nobody needs a column in which nothing stands
    expect(tablesIn(CHANGED, { cells: [{ cell: 'B2', before: [], now: '1' }] }).tables[0]).toMatchObject({ columns: ['cell', 'now'] })
  })
  test.each<[string, unknown]>([
    ['nothing in it', { cells: [] }],
    ['entries with a group inside', { cells: [{ cell: 'B2', before: { a: 1 } }] }],
    ['entries with a long list inside', { cells: [{ cell: 'B2', before: Array.from({ length: 21 }, String) }] }],
    ['entries with a list of lists inside', { cells: [{ cell: 'B2', before: [['a']] }] }],
    ['entries with a list of large groups inside', { cells: [{ cell: 'B2', before: [{ a: 1, b: 2, c: 3, d: 4 }] }] }],
    ['an entry that is no group', { cells: [cell('B2', '1', '2'), null] }],
    ['more columns than there is room for', { cells: [{ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8 }] }],
    ['one column', { cells: [{ cell: 'B2' }] }],
    ['not what the schema says', { cells: 'B2' }],
    ['no group at all', 'B2'],
    ['nothing', null],
  ])('%s stays in lines', (_, value) => {
    expect(tablesIn(CHANGED, value)).toEqual({ tables: [], rest: value, after: null })
  })
})

test('the line of a try says how many entries came, and not the first value of the first one', () => {
  const written = [{ name: 'Sheet', value: 'January' }, { name: 'Cell', value: 'B2' }]
  expect(headOf(CHANGED, { sheet: 'January', cells: [cell('B2', '4000', '4200'), cell('B3', '3900', '3950')] }, written)).toEqual({ count: 2 })
  // the sheet had another name in the form
  expect(headOf(CHANGED, { sheet: 'April', cells: [cell('B2', '4000', '4200')] }, written)).toEqual([{ name: 'Sheet', value: 'April' }])
})

describe('what an action that takes a try back begins with', () => {
  const schema = { type: 'object', required: ['file', 'cells'], properties: { file: { type: 'string' }, sheet: { type: 'string' }, cells: { type: 'array', items: CELL } } } as never
  test('the values of the same name, first those of the answer, and no other', () => {
    const cells = [cell('B2', '1', '2')]
    expect(inputOfUndo(schema, { file: 'a.xlsx', cells: [{ cell: 'B2', number: '2' }], formulas: true }, { sheet: 'April', cells })).toEqual({ file: 'a.xlsx', sheet: 'April', cells })
  })
  test('nothing, when a value that it needs is missing', () => {
    expect(inputOfUndo(schema, { file: 'a.xlsx' }, { sheet: 'April' })).toBeNull()
    expect(inputOfUndo(schema, { file: 'a.xlsx', cells: [] }, [cell('B2', '1', '2')])).toEqual({ file: 'a.xlsx', cells: [] })
    expect(inputOfUndo(schema, { file: 'a.xlsx' }, null)).toBeNull()
  })
})
