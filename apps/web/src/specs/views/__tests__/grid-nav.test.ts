/**
 * SPC-11 step 6: the table's keyboard grid, one Tab stop moved with the arrow keys, Home, End and the page keys, over
 * item rows and the rows that are one cell (groups, "more", projects).
 */
import { describe, expect, test } from 'bun:test'
import { cellId, clampPos, moveCell, parseCellId, withRow, type GridRowKind } from '../model/grid-nav'

const rows: GridRowKind[] = ['span', 'item', 'item', 'span', 'item', 'span']
const shape = { rows, cols: 4, page: 2 }

describe('keyboard grid', () => {
  test('arrows move one cell; they stop at the edges; Left and Right do nothing in a one-cell row', () => {
    expect(moveCell({ row: 1, col: 1 }, { key: 'ArrowRight' }, shape)).toEqual({ row: 1, col: 2 })
    expect(moveCell({ row: 1, col: 3 }, { key: 'ArrowRight' }, shape)).toEqual({ row: 1, col: 3 })
    expect(moveCell({ row: 1, col: 0 }, { key: 'ArrowLeft' }, shape)).toEqual({ row: 1, col: 0 })
    expect(moveCell({ row: 1, col: 2 }, { key: 'ArrowDown' }, shape)).toEqual({ row: 2, col: 2 })
    expect(moveCell({ row: 5, col: 2 }, { key: 'ArrowDown' }, shape)).toEqual({ row: 5, col: 2 })
    expect(moveCell({ row: 0, col: 2 }, { key: 'ArrowUp' }, shape)).toEqual({ row: 0, col: 2 })
    expect(moveCell({ row: 3, col: 2 }, { key: 'ArrowRight' }, shape)).toEqual({ row: 3, col: 2 })
  })

  test('through a group row the column is kept for the next item row', () => {
    const into = moveCell({ row: 2, col: 3 }, { key: 'ArrowDown' }, shape)!
    expect(into).toEqual({ row: 3, col: 3 })
    expect(cellId(into, rows)).toBe('3:*')
    expect(moveCell(into, { key: 'ArrowDown' }, shape)).toEqual({ row: 4, col: 3 })
  })

  test('Home and End go to the row ends, with Ctrl (or Cmd) to the first and last cell; the page keys move a page', () => {
    expect(moveCell({ row: 2, col: 2 }, { key: 'Home' }, shape)).toEqual({ row: 2, col: 0 })
    expect(moveCell({ row: 2, col: 0 }, { key: 'End' }, shape)).toEqual({ row: 2, col: 3 })
    expect(moveCell({ row: 2, col: 2 }, { key: 'Home', ctrlKey: true }, shape)).toEqual({ row: 0, col: 0 })
    expect(moveCell({ row: 2, col: 2 }, { key: 'End', metaKey: true }, shape)).toEqual({ row: 5, col: 3 })
    expect(moveCell({ row: 1, col: 1 }, { key: 'PageDown' }, shape)).toEqual({ row: 3, col: 1 })
    expect(moveCell({ row: 4, col: 1 }, { key: 'PageDown' }, shape)).toEqual({ row: 5, col: 1 })
    expect(moveCell({ row: 1, col: 1 }, { key: 'PageUp' }, shape)).toEqual({ row: 0, col: 1 })
  })

  test('other keys, Alt with an arrow and an empty table move nothing', () => {
    expect(moveCell({ row: 1, col: 1 }, { key: 'Enter' }, shape)).toBeNull()
    expect(moveCell({ row: 1, col: 1 }, { key: 'a' }, shape)).toBeNull()
    expect(moveCell({ row: 1, col: 1 }, { key: 'ArrowDown', altKey: true }, shape)).toBeNull()
    expect(moveCell({ row: 0, col: 0 }, { key: 'ArrowDown' }, { rows: [], cols: 4, page: 2 })).toBeNull()
  })

  test('the Tab stop stays inside the rows there are when rows go (live updates, filters)', () => {
    expect(clampPos({ row: 9, col: 7 }, { rows, cols: 4 })).toEqual({ row: 5, col: 3 })
    expect(moveCell({ row: 9, col: 7 }, { key: 'ArrowUp' }, shape)).toEqual({ row: 4, col: 3 })
  })

  test('cell ids name the cell, a one-cell row by its row; the windowed rows always hold the Tab stop', () => {
    expect(cellId({ row: 2, col: 1 }, rows)).toBe('2:1')
    expect(parseCellId('2:1', 3)).toEqual({ row: 2, col: 1 })
    expect(parseCellId('3:*', 2)).toEqual({ row: 3, col: 2 })
    expect(parseCellId(undefined, 0)).toBeNull()
    expect(parseCellId('x', 0)).toBeNull()
    expect(withRow([10, 11, 12], 3)).toEqual([3, 10, 11, 12])
    expect(withRow([10, 11, 12], 11)).toEqual([10, 11, 12])
    expect(withRow([10, 11, 12], null)).toEqual([10, 11, 12])
  })
})
