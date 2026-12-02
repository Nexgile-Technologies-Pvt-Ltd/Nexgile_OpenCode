/**
 * WEB-07 step 1: `SettingsTable`'s rows are reached with the keyboard: Arrow Down and Up move one row and stop at the
 * ends, Home and End go to the first and last; any other key leaves the focus where it is.
 */
import { describe, expect, test } from 'bun:test'
import { rowFocusTarget } from '../components/SettingsTable'

describe('rowFocusTarget', () => {
  test('arrows move one row and stop at the ends', () => {
    expect(rowFocusTarget('ArrowDown', 0, 3)).toBe(1)
    expect(rowFocusTarget('ArrowDown', 2, 3)).toBe(2)
    expect(rowFocusTarget('ArrowUp', 2, 3)).toBe(1)
    expect(rowFocusTarget('ArrowUp', 0, 3)).toBe(0)
  })

  test('Home and End', () => {
    expect(rowFocusTarget('Home', 2, 3)).toBe(0)
    expect(rowFocusTarget('End', 0, 3)).toBe(2)
  })

  test('other keys, and an empty table, do nothing', () => {
    expect(rowFocusTarget('Enter', 1, 3)).toBeNull()
    expect(rowFocusTarget('Tab', 1, 3)).toBeNull()
    expect(rowFocusTarget('ArrowDown', 0, 0)).toBeNull()
  })

  test('a single row stays put', () => {
    expect(rowFocusTarget('ArrowDown', 0, 1)).toBe(0)
    expect(rowFocusTarget('End', 0, 1)).toBe(0)
  })
})
