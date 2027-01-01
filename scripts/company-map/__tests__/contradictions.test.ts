/** The counter of `bun run map:contradictions` (USE-5): what is right, what was missed, and what is a wrong one. */
import { describe, expect, test } from 'bun:test'
import { byProgram, count } from '../contradictions.ts'

describe('the sentences that say something else than the map', () => {
  test('the program alone finds nine of the fifteen, and none that only looks like it', () => {
    const { found, of, missed, wrong } = count(byProgram())
    expect([found, of, missed.length, wrong]).toEqual([9, 15, 6, []])
  })
  test('the right entry at the wrong sentence, or another entry at the right one, is a wrong one', () => {
    const [first] = byProgram()
    expect(count([first!]).found).toBe(1)
    // found twice counts once
    expect(count([first!, first!])).toMatchObject({ found: 1, wrong: [] })
    for (const other of [{ ...first!, criterion: '9.9' }, { ...first!, entry: 'word/made-up' }]) expect(count([other])).toMatchObject({ found: 0, wrong: [other] })
  })
})
