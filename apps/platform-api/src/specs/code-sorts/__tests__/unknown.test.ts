import { describe, expect, test } from 'bun:test'
import { CODE_SORT_LIMITS } from '@nexgile/platform-client'
import { unknownKinds } from '../unknown.ts'

describe('the kinds of file that nothing reads', () => {
  test('are added up by their ending, the most files first, and names without an ending behind them', () => {
    expect(unknownKinds([])).toEqual([])
    expect(unknownKinds(['.scx', '', '.prg', '.prg', ''].map((ending) => ({ ending, files: 1 })))).toEqual([{ ending: '.prg', files: 2 }, { ending: '.scx', files: 1 }, { ending: '', files: 2 }])
  })

  test('at most so many are named: the smallest are one entry, together with what an earlier list did not name', () => {
    const many = Array.from({ length: CODE_SORT_LIMITS.unknownKinds + 3 }, (_, i) => ({ ending: `.k${i}`, files: 100 - i }))
    const shown = unknownKinds([...many, { ending: null, files: 5 }])
    expect(shown).toHaveLength(CODE_SORT_LIMITS.unknownKinds + 1)
    expect(shown[0]).toEqual({ ending: '.k0', files: 100 })
    expect(shown.at(-1)).toEqual({ ending: null, files: 92 + 91 + 90 + 5 })
    // nothing is lost or counted twice when two repositories are added up
    expect(unknownKinds([...shown, ...shown]).reduce((n, k) => n + k.files, 0)).toBe(2 * shown.reduce((n, k) => n + k.files, 0))
  })
})
