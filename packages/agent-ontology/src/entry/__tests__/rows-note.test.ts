import { expect, test } from 'bun:test'
import { rowsNote, rowsOfNote } from '../index.ts'

test('what the check of a table writes about its rows is read back as the same number', () => {
  for (const rows of [0, 1, 999, 1_000, 1_204_331, 9_007_199_254_740_991]) for (const isGuess of [true, false]) expect(rowsOfNote(rowsNote(rows, isGuess))).toEqual({ rows, isGuess })
  expect([rowsNote(1, false), rowsNote(1_204_331, true)]).toEqual(['1 row.', 'About 1,204,331 rows.'])
})

test('another sentence is no number of rows', () => {
  for (const other of [null, undefined, '', 'The column region_cd is not there.', '12 rows were looked at.', ', rows.', '99999999999999999999 rows.']) expect(rowsOfNote(other)).toBeNull()
})
