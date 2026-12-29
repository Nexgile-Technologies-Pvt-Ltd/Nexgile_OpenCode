import { describe, expect, test } from 'bun:test'
import { codeText } from '@nexgile/spec-model/code-evidence'
import { addedPlaces, fileChange, followCode, isTelling, newPlace } from '../follow.ts'

const BEFORE = [
  "import { log } from './log'",
  '',
  'export function refund(amount: number): string {',
  '  const limit = 500',
  '  if (amount > limit) {',
  "    log('a second person is asked')",
  "    return 'approval'",
  '  }',
  "  return 'paid'",
  '}',
  '',
  'export function fee(days: number): number {',
  '  if (days < 14) return 0',
  '  return days * 2',
  '}',
]

/** Follows the lines `from` to `to` of `before`. */
const follow = (after: readonly string[], from: number, to = from, before: readonly string[] | null = BEFORE) =>
  followCode(fileChange(before, after), codeText(before ?? BEFORE, { from, to }), { from, to })
/** The file with a line in another form (a string), several in its place, or none. */
const withLine = (n: number, ...lines: string[]) => [...BEFORE.slice(0, n - 1), ...lines, ...BEFORE.slice(n)]

describe('where lines are after a push', () => {
  test('a change somewhere else in the file only moves them', () => {
    expect(follow(['// billing', '', ...BEFORE], 4)).toEqual({ state: 'here', range: { from: 6, to: 6 } })
    expect(follow(BEFORE.slice(2), 4, 5)).toEqual({ state: 'here', range: { from: 2, to: 3 } })
    expect(follow(withLine(13, '  if (days < 30) return 0'), 4, 5)).toEqual({ state: 'here', range: { from: 4, to: 5 } })
  })

  test('another limit is a change, of the line that has it and of no other', () => {
    const after = withLine(4, '  const limit = 300')
    expect(follow(after, 4)).toEqual({ state: 'changed', range: { from: 4, to: 4 } })
    expect(follow(after, 3, 9)).toEqual({ state: 'changed', range: { from: 3, to: 9 } })
    for (const line of [3, 5, 6, 7, 9, 13, 14]) expect(follow(after, line)).toEqual({ state: 'here', range: { from: line, to: line } })
  })

  test('letter case, a sign, a word: each is a change; indentation and line breaks are none', () => {
    expect(follow(withLine(5, '  if (amount >= limit) {'), 5).state).toBe('changed')
    expect(follow(withLine(7, "    return 'Approval'"), 7).state).toBe('changed')
    expect(follow(BEFORE.map((l) => l.replace(/^ +/, (s) => '\t'.repeat(s.length / 2))), 4, 7)).toEqual({ state: 'here', range: { from: 4, to: 7 } })
    // a formatter that breaks a line: the words are the same
    expect(follow(withLine(13, '  if (', '    days < 14', '  )', '    return 0'), 13)).toEqual({ state: 'here', range: { from: 13, to: 16 } })
    // and one that puts them on one line
    expect(follow([...BEFORE.slice(0, 3), '  const limit = 500; if (amount > limit) {'.replace(';', ''), ...BEFORE.slice(5)], 4, 5)).toEqual({ state: 'here', range: { from: 4, to: 4 } })
  })

  test('a line put between them is a change of the whole, not of each', () => {
    const after = [...BEFORE.slice(0, 5), '    audit(amount)', ...BEFORE.slice(5)]
    expect(follow(after, 5, 7)).toEqual({ state: 'changed', range: { from: 5, to: 8 } })
    expect(follow(after, 5)).toEqual({ state: 'here', range: { from: 5, to: 5 } })
    // an empty one is not
    expect(follow([...BEFORE.slice(0, 5), '', ...BEFORE.slice(5)], 5, 7)).toEqual({ state: 'here', range: { from: 5, to: 8 } })
  })

  test('a function moved in its file is found again', () => {
    const moved = [...BEFORE.slice(0, 2), ...BEFORE.slice(11), '', ...BEFORE.slice(2, 10)]
    expect(follow(moved, 4, 7)).toEqual({ state: 'here', range: { from: 9, to: 12 } })
    expect(follow(moved, 13)).toEqual({ state: 'here', range: { from: 4, to: 4 } })
  })

  test('lines that were taken out are gone, also when their neighbours changed', () => {
    expect(follow(withLine(13), 13)).toEqual({ state: 'gone' })
    expect(follow([...BEFORE.slice(0, 2)], 4, 7)).toEqual({ state: 'gone' })
    expect(follow([], 4)).toEqual({ state: 'gone' })
    expect(follow([...BEFORE.slice(0, 11), 'export function fee(days: number, rate: number): number {', '  return days * rate', '}'], 13).state).toBe('changed')
  })
})

describe('equal blocks', () => {
  const TWO = ['function a() {', '  if (x > 10) return stop()', '}', 'function b() {', '  if (x > 10) return stop()', '}']
  const at = (after: readonly string[], line: number) => follow(after, line, line, TWO)

  test('each keeps its own place', () => {
    const after = ['// new', ...TWO]
    expect(at(after, 2)).toEqual({ state: 'here', range: { from: 3, to: 3 } })
    expect(at(after, 5)).toEqual({ state: 'here', range: { from: 6, to: 6 } })
  })

  test('a change of one is seen although the other still has the words', () => {
    const first = TWO.with(1, '  if (x > 20) return stop()')
    expect(at(first, 2)).toEqual({ state: 'changed', range: { from: 2, to: 2 } })
    expect(at(first, 5)).toEqual({ state: 'here', range: { from: 5, to: 5 } })
    const second = TWO.with(4, '  if (x > 20) return stop()')
    expect(at(second, 2)).toEqual({ state: 'here', range: { from: 2, to: 2 } })
    expect(at(second, 5)).toEqual({ state: 'changed', range: { from: 5, to: 5 } })
  })

  test('one that is taken out is gone, and never the other one', () => {
    expect(at(TWO.slice(3), 2)).toEqual({ state: 'gone' })
    expect(at(TWO.slice(3), 5)).toEqual({ state: 'here', range: { from: 2, to: 2 } })
    expect(at(TWO.slice(0, 3), 5)).toEqual({ state: 'gone' })
  })
})

describe('words that could stand anywhere', () => {
  const SHORT = ['function open() {', '  return true', '}', 'function shut() {', '  return no', '}']

  test('are not followed to another place', () => {
    expect(isTelling('return true', false)).toBe(false)
    expect(isTelling('const limit = 500', false)).toBe(true)
    expect(isTelling('const limit = 500', true)).toBe(false)
    // `return true` became `return maybe`, and a new function has the old words
    const after = [...SHORT.with(1, '  return maybe'), 'function third() {', '  return true', '}']
    expect(follow(after, 2, 2, SHORT)).toEqual({ state: 'changed', range: { from: 2, to: 2 } })
  })

  test('longer ones are, when the place they left has other lines now', () => {
    const LONG = ['begin()', "if (customer.country === 'DE' && order.total > 150) skipShipping(order)", 'end()']
    const after = ['begin()', 'applyShippingRules(order)', 'end()', '', 'function applyShippingRules(order) {', `  ${LONG[1]!}`, '}']
    expect(follow(after, 2, 2, LONG)).toEqual({ state: 'here', range: { from: 6, to: 6 } })
  })
})

describe('limits', () => {
  test('what stands in their place is at most as long as one source', () => {
    const many = Array.from({ length: 60 }, (_, i) => `  step${i}()`)
    expect(follow(withLine(4, ...many), 4)).toEqual({ state: 'changed', range: { from: 4, to: 23 } })
    // words that a formatter spread over more lines than one source has
    const words = Array.from({ length: 30 }, (_, i) => `a${i}`)
    const one = ['x()', `call(${words.join(', ')})`, 'y()']
    const spread = ['x()', 'call(', ...words.map((w, i) => `  ${w}${i < words.length - 1 ? ',' : ''}`), ')', 'y()']
    expect(follow(spread, 2, 2, one)).toEqual({ state: 'changed', range: { from: 2, to: 21 } })
  })

  test('a file of 60,000 lines that was written anew is compared in a moment', () => {
    const before = Array.from({ length: 60_000 }, (_, i) => `row ${i} of the first form`)
    const after = before.map((l, i) => (i % 3 === 0 ? l.replace('first', 'second') : l))
    const start = performance.now()
    const file = fileChange(before, after)
    expect(followCode(file, before[30_001]!, { from: 30_002, to: 30_002 })).toEqual({ state: 'here', range: { from: 30_002, to: 30_002 } })
    expect(followCode(file, before[30_000]!, { from: 30_001, to: 30_001 }).state).toBe('changed')
    expect(performance.now() - start).toBeLessThan(5_000)
  })
})

describe('without the file of before (a forced push took its commit)', () => {
  test('the nearest place that has the words, else gone', () => {
    const words = '  if (x > 10) return stop()'
    const after = ['a()', words, 'b()', 'c()', words, 'd()']
    const at = (line: number) => followCode(fileChange(null, after), words, { from: line, to: line })
    expect(at(1)).toEqual({ state: 'here', range: { from: 2, to: 2 } })
    expect(at(5)).toEqual({ state: 'here', range: { from: 5, to: 5 } })
    expect(at(40)).toEqual({ state: 'here', range: { from: 5, to: 5 } })
    expect(followCode(fileChange(null, ['a()']), words, { from: 1, to: 1 })).toEqual({ state: 'gone' })
  })
})

describe('lines that came back, or came to another file', () => {
  test('only a place that is new', () => {
    const gone = withLine(13)
    expect(newPlace(fileChange(gone, BEFORE), BEFORE[12]!)).toEqual({ from: 13, to: 13 })
    expect(newPlace(fileChange(BEFORE, [...BEFORE, '// end']), BEFORE[12]!)).toBeNull()
  })

  test('what a diff added, with the lines beside it', () => {
    const patch = ['@@ -1,2 +1,5 @@', " import { log } from './log'", '+export const limit = 500', '+', ' export function refund() {', '+  check(limit)', '@@ -20,3 +23,3 @@ class A {', ' {', '-  old()', '+  const days = 14', ' }', '\\ No newline at end of file'].join('\n')
    const find = addedPlaces(patch, 'src/a.ts')
    expect(find('export const limit = 500')).toEqual([{ from: 2, to: 2 }])
    expect(find('const days=14')).toEqual([{ from: 24, to: 24 }])
    expect(find('export function refund() {\n check(limit)')).toEqual([{ from: 4, to: 5 }])
    // lines that were there before, lines that were taken out, a heading of the diff
    expect(find("import { log } from './log'")).toEqual([])
    expect(find('old()')).toEqual([])
    expect(find('class A {')).toEqual([])
  })

  test('what a diff added to a program of a mainframe, without the numbers of its cards', () => {
    const card = (line: string, n: number) => line.padEnd(72) + String(n).padStart(8, '0')
    const check = ['           IF WS-DAYS > 14', '              MOVE 5 TO WS-FEE']
    const patch = ['@@ -4,1 +4,3 @@', ` ${card('           MOVE 0 TO WS-FEE.', 400)}`, ...check.map((l, i) => `+${card(l, 500 + i * 100)}`)].join('\n')
    expect(addedPlaces(patch, 'cobol/DUEFEE.cbl')(check.join('\n'))).toEqual([{ from: 5, to: 6 }])
    // the diff of a free program may not show that it is one
    expect(addedPlaces(['@@ -4,0 +4,2 @@', '+if days > 14', '+move 5 to fee'].join('\n'), 'cobol/free.cbl')('if days > 14\nmove 5 to fee')).toEqual([{ from: 4, to: 5 }])
  })
})
