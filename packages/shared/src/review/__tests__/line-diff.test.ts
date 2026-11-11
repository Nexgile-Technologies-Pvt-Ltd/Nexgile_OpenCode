import { describe, expect, it } from 'bun:test'
import { acceptHunk, computeHunks, HunkConflictError, revertHunk, splitLines } from '../line-diff.ts'

/** Apply every hunk to `before` the way the review does (accepting each into the baseline). */
function acceptAll(before: string, after: string): string {
  let baseline = before
  for (;;) {
    const [first] = computeHunks(baseline, after)
    if (!first) return baseline
    baseline = acceptHunk(baseline, first)
  }
}

/** Reject every hunk, one at a time, from the last to the first. */
function rejectAll(before: string, after: string): string {
  let current = after
  for (;;) {
    const hunks = computeHunks(before, current)
    const last = hunks[hunks.length - 1]
    if (!last) return current
    current = revertHunk(current, last)
  }
}

describe('splitLines', () => {
  it('keeps line terminators so joining is lossless', () => {
    for (const text of ['', 'a', 'a\n', 'a\nb', 'a\r\nb\r\n', '\n\n', 'x\n\ny']) {
      expect(splitLines(text).join('')).toBe(text)
    }
    expect(splitLines('a\nb')).toEqual(['a\n', 'b'])
  })
})

describe('computeHunks', () => {
  it('returns no hunks for identical text', () => {
    expect(computeHunks('a\nb\n', 'a\nb\n')).toEqual([])
  })

  it('finds separate change blocks as separate hunks', () => {
    const before = 'one\ntwo\nthree\nfour\nfive\n'
    const after = 'one\nTWO\nthree\nfour\nFIVE\nsix\n'
    const hunks = computeHunks(before, after)
    expect(hunks).toHaveLength(2)
    expect(hunks[0]).toMatchObject({ oldStart: 1, oldLines: ['two\n'], newStart: 1, newLines: ['TWO\n'] })
    expect(hunks[1]).toMatchObject({ oldStart: 4, oldLines: ['five\n'], newStart: 4, newLines: ['FIVE\n', 'six\n'] })
    expect(hunks[0]!.id).not.toBe(hunks[1]!.id)
  })

  it('handles pure additions, pure deletions and a created file', () => {
    expect(computeHunks('a\nc\n', 'a\nb\nc\n')).toMatchObject([{ oldStart: 1, oldLines: [], newStart: 1, newLines: ['b\n'] }])
    expect(computeHunks('a\nb\nc\n', 'a\nc\n')).toMatchObject([{ oldStart: 1, oldLines: ['b\n'], newStart: 1, newLines: [] }])
    expect(computeHunks('', 'x\ny\n')).toMatchObject([{ oldStart: 0, oldLines: [], newStart: 0, newLines: ['x\n', 'y\n'] }])
  })

  it('treats a missing final newline as a change to the last line', () => {
    expect(computeHunks('a\nb', 'a\nb\n')).toMatchObject([{ oldLines: ['b'], newLines: ['b\n'] }])
  })

  it('round-trips: accepting every hunk gives the new text, rejecting every hunk gives the old text', () => {
    const cases: Array<[string, string]> = [
      ['', 'new file\n'],
      ['gone\n', ''],
      ['a\nb\nc\nd\ne\nf\ng\n', 'a\nB\nc\nd\nE\nE2\ng\nh\n'],
      ['x\r\ny\r\nz\r\n', 'x\r\nY\r\nz\r\n'],
      ['1\n2\n3\n4\n5\n6\n7\n8\n9\n', '0\n1\n3\n4\n4.5\n5\n6\n8\n9\n10'],
      ['same\nsame\nsame\n', 'same\nother\nsame\nsame\n'],
    ]
    for (const [before, after] of cases) {
      expect(acceptAll(before, after)).toBe(after)
      expect(rejectAll(before, after)).toBe(before)
    }
  })

  it('round-trips on random edits', () => {
    let seed = 42
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return seed % n
    }
    for (let round = 0; round < 200; round++) {
      const before = Array.from({ length: rand(30) }, () => `line ${rand(8)}\n`)
      const after = before.slice()
      for (let edit = 0; edit < 1 + rand(6); edit++) {
        const at = rand(after.length + 1)
        const op = rand(3)
        if (op === 0) after.splice(at, 0, `added ${rand(5)}\n`)
        else if (op === 1) after.splice(at, 1)
        else after.splice(at, 1, `changed ${rand(5)}\n`)
      }
      const a = before.join('')
      const b = after.join('')
      expect(acceptAll(a, b)).toBe(b)
      expect(rejectAll(a, b)).toBe(a)
      const hunks = computeHunks(a, b)
      // Rejecting any single hunk only undoes that block.
      for (const hunk of hunks) {
        const partial = revertHunk(b, hunk)
        expect(computeHunks(a, partial).length).toBeLessThanOrEqual(hunks.length)
      }
    }
  })
})

describe('revertHunk / acceptHunk', () => {
  it('refuses to apply a hunk to text that no longer matches', () => {
    const [hunk] = computeHunks('a\nb\n', 'a\nB\n')
    expect(() => revertHunk('a\nchanged since\n', hunk!)).toThrow(HunkConflictError)
    expect(() => acceptHunk('a\nnot the baseline\n', hunk!)).toThrow(HunkConflictError)
  })

  it('rejecting one of two hunks keeps the other change', () => {
    const before = 'a\nb\nc\nd\n'
    const after = 'A\nb\nc\nD\n'
    const [first, second] = computeHunks(before, after)
    expect(revertHunk(after, first!)).toBe('a\nb\nc\nD\n')
    expect(revertHunk(after, second!)).toBe('A\nb\nc\nd\n')
  })
})
