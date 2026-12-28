/** The beginning of a table in a file, for a person who looks at it (SBX-3). */
import { describe, expect, test } from 'bun:test'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { excelFile, formula } from '@nexgile/file-readers/testing/excel-file'
import { fixture } from '@nexgile/file-readers/testing/fixtures'
import { createDocumentReader, type TableBeginOrder } from '../index.ts'

const reader = createDocumentReader()
const begin = (type: string, bytes: Uint8Array | string, order: Partial<TableBeginOrder> = {}) => reader.begin(type, typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes, { sheet: 1, rows: 3, columns: 3, letters: 10, ...order })

describe('the beginning of a table', () => {
  test('of a text: the first rows, and how many there are in all', async () => {
    expect(await begin(TYPES.csv, `supplier;amount\n${Array.from({ length: 5000 }, (_, n) => `S${n};${n},50`).join('\n')}\n`)).toEqual({
      ok: true, sheets: [], count: 5001, columns: 2, rows: [{ number: 1, cells: ['supplier', 'amount'] }, { number: 2, cells: ['S0', '0,50'] }, { number: 3, cells: ['S1', '1,50'] }],
    })
  }, 30_000)

  test('of a workbook: a sheet by its number among those that are shown, with what the cells show, and null for what a program would calculate', async () => {
    const book = excelFile({ sheets: [{ name: 'Sums', rows: [['Name', 'Sum'], ['A', formula('1+1')], ['B', 2.5]] }, { name: 'Kept', state: 'hidden', rows: [['no']] }, { name: 'More', rows: [[], [null, 'below']] }] })
    expect(await begin(TYPES.xlsx, book)).toEqual({ ok: true, sheets: ['Sums', 'More'], count: 3, columns: 2, rows: [{ number: 1, cells: ['Name', 'Sum'] }, { number: 2, cells: ['A', null] }, { number: 3, cells: ['B', '2.5'] }] })
    expect(await begin(TYPES.xlsx, book, { sheet: 2 })).toMatchObject({ ok: true, count: 1, rows: [{ number: 2, cells: ['', 'below'] }] })
    expect(await begin(TYPES.xlsx, book, { sheet: 3 })).toEqual({ ok: false, why: 'no_sheet' })
    expect(await begin(TYPES.csv, 'a;1', { sheet: 2 })).toEqual({ ok: false, why: 'no_sheet' })
  }, 30_000)

  test('is cut at the columns and letters that are asked for, and says how many columns there are', async () => {
    expect(await begin(TYPES.csv, 'one,two,three,four\nabcdefghij,abcdefghijk,😀😀😀😀😀😀,x\n')).toEqual({ ok: true, sheets: [], count: 2, columns: 4, rows: [{ number: 1, cells: ['one', 'two', 'three'] }, { number: 2, cells: ['abcdefghij', 'abcdefghij…', '😀😀😀😀😀…'] }] })
  }, 30_000)

  test('of an empty file is empty, and of a file that nobody can read it says why', async () => {
    expect(await begin(TYPES.csv, '')).toEqual({ ok: true, sheets: [], count: 0, columns: 0, rows: [] })
    expect(await begin(TYPES.xlsx, fixture('locked/pricing.xlsx'))).toEqual({ ok: false, why: 'password' })
    expect(await begin(TYPES.xlsx, 'PK no book')).toEqual({ ok: false, why: 'damaged' })
    expect(await begin(TYPES.xlsx, excelFile({ sheets: [{ name: 'Empty', rows: [] }] }))).toMatchObject({ ok: true, sheets: ['Empty'], count: 0, rows: [] })
  }, 30_000)
})
