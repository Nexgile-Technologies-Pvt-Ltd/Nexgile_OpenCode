/** Marking lines of a difference (PRQ-5): with a press and Shift, with the arrows, and from change to change. */
import { describe, expect, test } from 'bun:test'
import { hunksOf } from '../../difference'
import { changeBeside, extended, linesOf, markOne, moved, wordsAt } from '../marking'

// 86 const items · −87 let sum · −88 for · +87 const v · +88 const sum · +89 log · 89/90 return · then a second piece
const HUNKS = hunksOf('@@ -86,4 +86,5 @@\n const items\n-let sum\n-for (;;)\n+const v\n+const sum\n+log()\n return\n@@ -200,3 +201,2 @@\n a\n-gone\n b')

describe('marked lines', () => {
  test('go from where somebody began to where they are, up and down, on one side of one piece', () => {
    const at = markOne('new', 88)
    expect(linesOf(extended(HUNKS, at, 'new', 90))).toEqual({ side: 'new', from: 88, to: 90 })
    expect(linesOf(extended(HUNKS, at, 'new', 86))).toEqual({ side: 'new', from: 86, to: 88 })
    // another side, another piece, and a line that is not shown
    expect(linesOf(extended(HUNKS, at, 'old', 88))).toEqual({ side: 'old', from: 88, to: 88 })
    expect(linesOf(extended(HUNKS, at, 'new', 201))).toEqual({ side: 'new', from: 201, to: 201 })
    expect(linesOf(extended(HUNKS, null, 'new', 87))).toEqual({ side: 'new', from: 87, to: 87 })
    const long = hunksOf(`@@ -0,0 +1,500 @@\n${Array.from({ length: 500 }, (_, n) => `+${n}`).join('\n')}`)
    expect(linesOf(extended(long, markOne('new', 1), 'new', 400))).toEqual({ side: 'new', from: 1, to: 400 })
    expect(linesOf(extended(long, markOne('new', 1), 'new', 401))).toEqual({ side: 'new', from: 401, to: 401 })
  })
  test('the arrows go from row to row as the page draws them', () => {
    const walk = (isSideBySide: boolean, by: 1 | -1) => {
      const seen: string[] = []
      for (let at = by === 1 ? markOne('new', 86) : markOne('new', 202); ;) {
        seen.push(`${at.side} ${at.active}`)
        const next = moved(HUNKS, isSideBySide, at, by, false)
        if (!next || seen.length > 20) return seen
        at = next
      }
    }
    expect(walk(false, 1)).toEqual(['new 86', 'old 87', 'old 88', 'new 87', 'new 88', 'new 89', 'new 90', 'new 201', 'old 201', 'new 202'])
    expect(walk(false, -1)).toEqual(walk(false, 1).reverse())
    expect(walk(true, 1)).toEqual(['new 86', 'new 87', 'new 88', 'new 89', 'new 90', 'new 201', 'old 201', 'old 202'])
    // who is on the left side stays there as long as something stands there
    expect(moved(HUNKS, true, markOne('old', 87), 1, false)).toEqual(markOne('old', 88))
    expect(moved(HUNKS, true, markOne('old', 88), 1, false)).toEqual(markOne('new', 89))
  })
  test('with Shift the lines on the way are marked, and the end of the piece ends it', () => {
    expect(linesOf(moved(HUNKS, false, markOne('new', 88), 1, true)!)).toEqual({ side: 'new', from: 88, to: 89 })
    expect(linesOf(moved(HUNKS, true, { side: 'new', anchor: 88, active: 89 }, -1, true)!)).toEqual({ side: 'new', from: 88, to: 88 })
    expect(moved(HUNKS, false, markOne('new', 90), 1, true)).toBeNull()
    expect(moved(HUNKS, false, markOne('new', 86), -1, true)).toBeNull()
  })
  test('N and P go from change to change: to the line that came, else to the one that went', () => {
    expect(changeBeside(HUNKS, null, 1)).toEqual(markOne('new', 87))
    expect(changeBeside(HUNKS, markOne('new', 86), 1)).toEqual(markOne('new', 87))
    // in the middle of a change the next one is another one
    expect(changeBeside(HUNKS, markOne('old', 87), 1)).toEqual(markOne('old', 201))
    expect(changeBeside(HUNKS, markOne('new', 88), 1)).toEqual(markOne('old', 201))
    expect(changeBeside(HUNKS, markOne('old', 201), 1)).toBeNull()
    expect(changeBeside(HUNKS, null, -1)).toEqual(markOne('old', 201))
    expect(changeBeside(HUNKS, markOne('old', 201), -1)).toEqual(markOne('new', 87))
    expect(changeBeside(HUNKS, markOne('new', 88), -1)).toBeNull()
    expect(changeBeside([], null, 1)).toBeNull()
    // two pieces that touch are two changes
    expect(changeBeside(hunksOf('@@ -1 +1 @@\n-a\n+b\n@@ -2 +2 @@\n-c\n+d'), markOne('new', 1), 1)).toEqual(markOne('new', 2))
  })
  test('their words are the ones of the file on that side, with the ones around them', () => {
    expect(wordsAt(HUNKS, { side: 'new', from: 87, to: 88 })).toEqual({ lines: ['const v', 'const sum'], before: 'const items', after: 'log()' })
    expect(wordsAt(HUNKS, { side: 'old', from: 87, to: 88 })).toEqual({ lines: ['let sum', 'for (;;)'], before: 'const items', after: 'return' })
    expect(wordsAt(HUNKS, { side: 'new', from: 201, to: 201 })).toEqual({ lines: ['a'], before: null, after: 'b' })
    expect(wordsAt(HUNKS, { side: 'new', from: 90, to: 91 })).toBeNull()
    // as the platform reads them: without the end that Windows gives a line
    expect(wordsAt(hunksOf('@@ -1 +1 @@\n-b\r\n+b'), { side: 'old', from: 1, to: 1 })!.lines).toEqual(['b'])
    const wide = wordsAt(hunksOf(`@@ -0,0 +1,9 @@\n${Array.from({ length: 9 }, () => `+${'x'.repeat(19_000)}`).join('\n')}`), { side: 'new', from: 1, to: 9 })!
    expect(wide.lines.join('').length).toBeLessThanOrEqual(100_000)
  })
})
