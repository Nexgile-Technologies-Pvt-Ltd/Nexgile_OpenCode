/**
 * Of a long project chat only its newest entries are drawn: how many, and that a chat never shows fewer than it did.
 * Scrolling, the browser's search and paper are in `apps/web/e2e/a-year-of-work.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { ENTRIES_PER_STEP, entriesAbove } from '../earlier-entries'

describe('entries that are not drawn', () => {
  test('a chat of up to a step is drawn whole, a longer one from its newest step on', () => {
    expect(entriesAbove(null, 0)).toBe(0)
    expect(entriesAbove(null, ENTRIES_PER_STEP)).toBe(0)
    expect(entriesAbove(null, ENTRIES_PER_STEP + 1)).toBe(1)
    expect(entriesAbove(null, 1_200)).toBe(1_200 - ENTRIES_PER_STEP)
  })

  test('new entries leave what is drawn drawn', () => {
    const kept = entriesAbove(null, 200)
    expect(entriesAbove(kept, 201)).toBe(kept)
    expect(entriesAbove(kept, 900)).toBe(kept)
    expect(entriesAbove(0, 900)).toBe(0)
  })

  test('a chat that became shorter shows its newest step, never an empty page', () => {
    expect(entriesAbove(140, 70)).toBe(70 - ENTRIES_PER_STEP)
    expect(entriesAbove(140, 20)).toBe(0)
  })
})
