import { describe, expect, test } from 'bun:test'
import { linesAt, markMoved, parsePatch, placeOf } from '../diff.ts'

const PATCH = [
  '@@ -40,4 +40,5 @@ import { round } from "./money"',
  ' ',
  ' export function total(items: Item[], voucher?: Voucher) {',
  '-  return round(items.reduce((s, i) => s + round(i.price * i.count), 0))',
  '+  const sum = items.reduce((s, i) => s + i.price * i.count, 0)',
  '+  return round(sum - voucher.amount)',
  ' }',
  '@@ -90,3 +91,3 @@ export function tax(sum: number) {',
  '   const rate = 0.19',
  '-  return sum * rate',
  '+  return round(sum * rate)',
  ' }',
  '\\ No newline at end of file',
  '',
].join('\n')

describe('parsePatch', () => {
  test('gives each line its number before and now', () => {
    const [first, second] = parsePatch(PATCH)
    expect(first!.heading).toBe('import { round } from "./money"')
    expect(first!.lines.map((l) => [l.sign, l.oldLine, l.newLine])).toEqual([[' ', 40, 40], [' ', 41, 41], ['-', 42, null], ['+', null, 42], ['+', null, 43], [' ', 43, 44]])
    expect(second!.lines.map((l) => [l.sign, l.oldLine, l.newLine])).toEqual([[' ', 90, 91], ['-', 91, null], ['+', null, 92], [' ', 92, 93]])
  })

  test('a new file, a deleted file, an empty context line without its space, Windows line ends', () => {
    expect(parsePatch('@@ -0,0 +1,2 @@\n+a\n+b')[0]!.lines.map((l) => l.newLine)).toEqual([1, 2])
    expect(parsePatch('@@ -1,2 +0,0 @@\n-a\n-b')[0]!.lines.map((l) => l.oldLine)).toEqual([1, 2])
    expect(parsePatch('@@ -1,3 +1,3 @@\n a\n\n-b\n+c')[0]!.lines.map((l) => [l.sign, l.newLine])).toEqual([[' ', 1], [' ', 2], ['-', null], ['+', 3]])
    expect(parsePatch('@@ -1 +1 @@\r\n-a\r\n+b\r\n'.replace('@@\r', '@@'))[0]!.lines.map((l) => l.text)).toEqual(['a', 'b'])
  })

  test('what is no patch has no hunks', () => {
    expect(parsePatch('')).toEqual([])
    expect(parsePatch('Binary files differ')).toEqual([])
  })
})

describe('placeOf', () => {
  const hunks = parsePatch(PATCH)

  test('the number alone, when the answer copied no line', () => {
    expect(placeOf(hunks, { line: 43, endLine: null, quote: '' })).toEqual({ side: 'new', line: 43, startLine: null })
  })

  test('the copied line wins over a wrong number', () => {
    expect(placeOf(hunks, { line: 40, endLine: null, quote: 'return round(sum - voucher.amount)' })).toEqual({ side: 'new', line: 43, startLine: null })
    expect(placeOf(hunks, { line: 4300, endLine: null, quote: '  return round(sum * rate)' })).toEqual({ side: 'new', line: 92, startLine: null })
  })

  test('a line that went stands on the old side', () => {
    expect(placeOf(hunks, { line: 91, endLine: null, quote: 'return sum * rate' })).toEqual({ side: 'old', line: 91, startLine: null })
  })

  test('a bracket is looked for only near its number', () => {
    expect(placeOf(hunks, { line: 93, endLine: null, quote: '}' })).toEqual({ side: 'new', line: 93, startLine: null })
    expect(placeOf(hunks, { line: 700, endLine: null, quote: '}' })).toBeNull()
  })

  test('several lines, moved with the first one, and cut where their hunk ends', () => {
    expect(placeOf(hunks, { line: 42, endLine: 43, quote: 'const sum = items.reduce((s, i) => s + i.price * i.count, 0)' })).toEqual({ side: 'new', line: 43, startLine: 42 })
    expect(placeOf(hunks, { line: 40, endLine: 41, quote: 'const sum = items.reduce((s, i) => s + i.price * i.count, 0)' })).toEqual({ side: 'new', line: 43, startLine: 42 })
    expect(placeOf(hunks, { line: 43, endLine: 92, quote: '' })).toEqual({ side: 'new', line: 44, startLine: 43 })
  })

  test('a line that is not in the difference has no place', () => {
    expect(placeOf(hunks, { line: 60, endLine: null, quote: 'something else entirely' })).toBeNull()
    expect(placeOf([], { line: 1, endLine: null, quote: 'x' })).toBeNull()
  })

  test('gives the lines of a place', () => {
    expect(linesAt(hunks, { side: 'new', line: 43, startLine: 42 }).map((l) => l.text.trim())).toEqual(['const sum = items.reduce((s, i) => s + i.price * i.count, 0)', 'return round(sum - voucher.amount)'])
    expect(linesAt(hunks, { side: 'old', line: 42, startLine: null })).toHaveLength(1)
  })
})

describe('markMoved', () => {
  const body = Array.from({ length: 12 }, (_, i) => `  const value${i} = compute(${i}, input)`)
  const file = (lines: string[]) => ({ hunks: parsePatch(`@@ -1,${lines.length} +1,${lines.length} @@\n${lines.join('\n')}`) })

  test('a block that left one file and came to another, with other spaces before it', () => {
    const files = [file(body.map((l) => `-${l}`)), file([...body.map((l) => `+  ${l}`), '+  return value1'])]
    markMoved(files)
    expect(files[0]!.hunks[0]!.lines.every((l) => l.moved)).toBe(true)
    expect(files[1]!.hunks[0]!.lines.filter((l) => !l.moved).map((l) => l.text.trim())).toEqual(['return value1'])
  })

  test('a changed line inside the block stays to be read', () => {
    const came = body.map((l, i) => (i === 6 ? l.replace('compute', 'guess') : l))
    const files = [file(body.map((l) => `-${l}`)), file(came.map((l) => `+${l}`))]
    markMoved(files)
    expect(files[1]!.hunks[0]!.lines.filter((l) => !l.moved).map((l) => l.text.trim())).toEqual(['const value6 = guess(6, input)'])
  })

  test('a few equal lines are chance, and copied code is new code', () => {
    const few = [file(body.slice(0, 3).map((l) => `-${l}`)), file(body.slice(0, 3).map((l) => `+${l}`))]
    markMoved(few)
    expect(few.some((f) => f.hunks[0]!.lines.some((l) => l.moved))).toBe(false)
    const copied = [file(body.map((l) => `-${l}`)), file(body.map((l) => `+${l}`)), file(body.map((l) => `+${l}`))]
    markMoved(copied)
    expect(copied[1]!.hunks[0]!.lines.every((l) => l.moved)).toBe(true)
    expect(copied[2]!.hunks[0]!.lines.some((l) => l.moved)).toBe(false)
  })

  test('5,000 moved lines take no time', () => {
    const lines = Array.from({ length: 5000 }, (_, i) => `  row(${i % 40}, "${i % 97}", other)`)
    const files = [file(lines.map((l) => `-${l}`)), file(lines.map((l) => `+${l}`))]
    const at = performance.now()
    markMoved(files)
    expect(performance.now() - at).toBeLessThan(2_000)
    expect(files[1]!.hunks[0]!.lines.every((l) => l.moved)).toBe(true)
  })
})
