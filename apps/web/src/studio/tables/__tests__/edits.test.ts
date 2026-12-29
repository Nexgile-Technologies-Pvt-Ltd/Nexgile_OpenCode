/** Changes of a decision table (STU-9), and the two lines below its rows. */
import { describe, expect, test } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { columnsOf, draftOf, readSheet, writeSheet, type TableDraft } from '@nexgile/agent-spec/tables'
import { anyWhereEmpty, chosen, clear, completed, fillDown, insertRow, isOpen, isSameDraft, newRowOf, otherwiseRowOf, removeRows, rowsIn, shiftRows, textAt, write } from '../edits'
import { at, type Area } from '../keys'
import { differenceWords } from '../table-words'
import { madeUp } from './made-up'

const { rule } = madeUp()
const columns = columnsOf(rule)
const draft = draftOf(rule)
const table = { columns, draft }
const lines = ({ rows, otherwise }: TableDraft) => [...rows.map(({ id, cells, note }) => `${id}: ${[...cells, note].join('|')}`), ...(otherwise ? [`otherwise: ${otherwise.join('|')}`] : [])]
const area = (row: number, column: number, toRow: number, toColumn: number): Area => ({ active: { row, column }, anchor: { row: toRow, column: toColumn }, begun: null })
const BEFORE = ['small: any|< 1000.00|team||', 'large: DE, AT|>= 1000.00|finance|3|', 'swiss: CH|>= 1000.00|board||']

test('a text goes into its cell in the way that all cells are written, and the other rows stay the same objects', () => {
  const next = write(table, [{ row: 1, column: 1, text: '>=2.500,50' }, { row: 1, column: 0, text: 'at;ch' }], [])
  expect(lines(next)).toEqual([BEFORE[0]!, 'large: AT, CH|>= 2500.50|finance|3|', BEFORE[2]!])
  expect([next.rows[0] === draft.rows[0], next.rows[2] === draft.rows[2]]).toEqual([true, true])
  // what nobody can read stays as it was typed
  expect(lines(write(table, [{ row: 0, column: 1, text: 'about 5' }], []))[0]).toBe('small: any|about 5|team||')
  expect(lines(write(table, [{ row: 0, column: 4, text: 'Since May' }], []))[0]).toBe('small: any|< 1000.00|team||Since May')
})

test('typing below the rows makes a row, and nothing makes none', () => {
  expect(lines(write(table, [{ row: 3, column: 2, text: 'team' }, { row: 3, column: 0, text: 'DE' }], ['row-6']))).toEqual([...BEFORE, 'row-7: DE||team||'])
  expect(write(table, [{ row: 3, column: 2, text: '  ' }], []).rows).toHaveLength(3)
})

test('the line for all other cases has results only, and is gone when it is empty', () => {
  const row = otherwiseRowOf(draft)
  const one = write(table, [{ row, column: 0, text: 'DE' }, { row, column: 2, text: 'Board' }, { row, column: 4, text: 'x' }], [])
  expect(one.otherwise).toEqual(['', '', 'board', ''])
  expect(isOpen(table, { row, column: 1 })).toBe(false)
  expect(isOpen(table, { row: newRowOf(draft), column: 1 })).toBe(true)
  expect(textAt({ columns, draft: one }, { row, column: 2 })).toBe('board')
  expect(clear({ columns, draft: one }, at(row, 2)).otherwise).toBeNull()
})

test('clearing leaves empty cells, and never makes a row', () => {
  expect(lines(clear(table, area(1, 0, 4, 1)))).toEqual([BEFORE[0]!, 'large: ||finance|3|', 'swiss: ||board||'])
})

test('Ctrl+D: the first line goes into the ones below it; one line gets the one above', () => {
  expect(lines(fillDown(table, area(0, 1, 2, 2), []))).toEqual([BEFORE[0]!, 'large: DE, AT|< 1000.00|team|3|', 'swiss: CH|< 1000.00|team||'])
  expect(lines(fillDown(table, at(2, 0), []))[2]).toBe('swiss: DE, AT|>= 1000.00|board||')
  // into the empty line: a new row
  expect(lines(fillDown(table, area(2, 0, 3, 3), []))[3]).toBe('row-1: CH|>= 1000.00|board||')
  expect(fillDown(table, at(0, 0), [])).toBe(draft)
  expect(fillDown(table, at(4, 2), [])).toBe(draft)
})

test('rows come, go and move, with the names they have', () => {
  expect(rowsIn(draft, area(4, 0, 1, 0))).toEqual({ from: 1, to: 2 })
  expect(rowsIn(draft, area(3, 0, 4, 0))).toBeNull()
  expect(removeRows(draft, { from: 0, to: 1 }).rows.map(({ id }) => id)).toEqual(['swiss'])
  expect(lines(insertRow(table, 1, ['row-1']))).toEqual([BEFORE[0]!, 'row-2: ||||', ...BEFORE.slice(1)])
  expect(shiftRows(draft, { from: 0, to: 1 }, 1)!.rows.map(({ id }) => id)).toEqual(['swiss', 'small', 'large'])
  expect(shiftRows(draft, { from: 1, to: 2 }, -1)!.rows.map(({ id }) => id)).toEqual(['large', 'swiss', 'small'])
  expect(shiftRows(draft, { from: 0, to: 0 }, -1)).toBeNull()
  expect(shiftRows(draft, { from: 1, to: 2 }, 1)).toBeNull()
})

test('what is copied is what stands there, for a spreadsheet', () => {
  expect(writeSheet(chosen(table, area(1, 0, 2, 2)))).toBe('DE, AT\t>= 1000.00\tfinance\nCH\t>= 1000.00\tboard')
  expect(readSheet(writeSheet(chosen(table, area(0, 0, 3, 4))))).toEqual(draft.rows.map(({ cells, note }) => [...cells, note]))
})

test('an empty condition is no "any" until the person says so', () => {
  const next = write(table, [{ row: 3, column: 2, text: 'team' }], [])
  expect(lines(anyWhereEmpty({ columns, draft: next }))[3]).toBe('row-1: any|any|team||')
  expect(anyWhereEmpty(table).rows[0]).toBe(draft.rows[0]!)
})

test('a word of a column is completed from its beginning, also in a list', () => {
  const [country, amount, by, days] = columns as [typeof columns[0], typeof columns[0], typeof columns[0], typeof columns[0]]
  expect(completed(country, 'a')).toBe('any')
  expect(completed(country, 'd')).toBe('dE')
  expect(completed(country, 'DE, c')).toBe('DE, cH')
  expect(completed(country, 'not (A')).toBe('not (AT')
  // "any" is no value of a list, and a result is never "any"
  expect(completed(country, 'DE, a')).toBe('DE, aT')
  expect(completed(by, 'a')).toBeNull()
  expect(completed(by, 'fin')).toBe('finance')
  for (const text of ['', 'DE', 'DE, ', 'x']) expect(completed(country, text), text).toBeNull()
  expect(completed(amount, '1')).toBeNull()
  expect(completed(days, '1')).toBeNull()
})

test('two tables with the same words are the same', () => {
  expect(isSameDraft(draft, structuredClone(draft))).toBe(true)
  expect(isSameDraft(draft, { ...draft, fits: 'first' })).toBe(false)
  expect(isSameDraft(draft, { ...draft, otherwise: ['', '', 'team', ''] })).toBe(false)
  expect(isSameDraft(draft, shiftRows(draft, { from: 0, to: 0 }, 1)!)).toBe(false)
})

test('whoever only hears the table hears what Undo has changed: a cell, how many of them, or how many rows there are now', () => {
  setupI18n()
  const words = (next: TableDraft, before = draft) => differenceWords(i18n.t, { columns, draft: before }, { columns, draft: next })
  expect(words(write(table, [{ row: 1, column: 0, text: 'at' }], []))).toBe(`${columns[0]!.title}, Row 2 (large): AT`)
  expect(words(clear(table, at(1, 0)))).toBe(`${columns[0]!.title}, Row 2 (large): empty`)
  expect(words(write(table, [{ row: 2, column: columns.length, text: 'Since May' }], []))).toBe('Note, Row 3 (swiss): Since May')
  expect(words(write(table, [{ row: otherwiseRowOf(draft), column: 2, text: 'board' }], []))).toBe(`${columns[2]!.title}, In all other cases: board`)
  expect(words(clear(table, area(0, 0, 1, 2)))).toMatch(/^[2-6] cells are different\.$/)
  expect(words(removeRows(draft, { from: 0, to: 1 }))).toBe('The table has 1 row now.')
  expect(words(draft, removeRows(draft, { from: 0, to: 0 }))).toBe('The table has 3 rows now.')
  // another way in which several rows fit is no cell
  expect(words({ ...draft, fits: 'list' })).toBe('')
})
