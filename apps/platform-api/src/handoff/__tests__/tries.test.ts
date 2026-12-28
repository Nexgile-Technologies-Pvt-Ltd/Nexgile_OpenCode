/**
 * CWK-4 without a database: which line of the item a line that was tried is, and what a test case gets of its lines. The rest, with
 * the test runs and the pull request: `test/handoff-tries.integration.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { CLOUD_RUN_TRY_LIMITS, type CloudRunTryLine } from '@nexgile/platform-client'
import { workItemSyncText } from '@nexgile/shared/threads/work-items'
import type { AcceptanceLine } from '../../specs/work-items/records.ts'
import { isLine, sourcesOf } from '../asked.ts'
import { verdictsOf } from '../tries.ts'

const item = (words: string): AcceptanceLine => ({ text: words, of: { itemId: 'i1', words } })
const tried = (line: number, text: string, result: CloudRunTryLine['result'] = 'holds', sentence = `Saw ${line}.`): CloudRunTryLine => ({ line, text, result, sentence })

describe('isLine', () => {
  test('the same words, whatever the spaces and lines between them', () => {
    expect(isLine('The basket is kept', 'The basket is kept')).toBe(true)
    expect(isLine('The basket is kept', '  The basket\n   is kept ')).toBe(true)
    expect(isLine('The basket is kept', 'The basket is kept after a reload')).toBe(false)
    expect(isLine('The basket is kept after a reload', 'The basket is kept')).toBe(false)
  })
  test('one that was cut for the way is the line it begins, with the mark of the cut or without', () => {
    const long = 'a word '.repeat(200)
    expect(isLine(`${long.slice(0, 300).trim()}…`, long)).toBe(true)
    expect(isLine(long.slice(0, CLOUD_RUN_TRY_LIMITS.lineChars), long)).toBe(true)
    expect(isLine(`${long.slice(0, 300).trim()}…`, `another ${long}`)).toBe(false)
  })
  test('nothing but the mark of a cut is no line', () => {
    expect(isLine('…', 'The basket is kept')).toBe(false)
    expect(isLine('', 'The basket is kept')).toBe(false)
  })
  test('a secret that was masked on the way does not hide the line', () => {
    const line = `The key ghp_${'a1B2c3D4e5'.repeat(4)} is refused`
    const told = workItemSyncText(line, CLOUD_RUN_TRY_LIMITS.lineChars)
    expect(told).not.toContain('a1B2c3')
    expect(isLine(told, line)).toBe(true)
  })
})

describe('sourcesOf', () => {
  const [one, two, three] = [item('One'), item('Two'), item('Three')]
  test('by the number while the words fit', () => {
    expect(sourcesOf([tried(1, 'One'), tried(3, 'Three')], [one, two, three])).toEqual([one.of, three.of])
  })
  test('by the words when the item got a line above it since, and nothing when it was worded anew or taken out', () => {
    expect(sourcesOf([tried(1, 'One'), tried(2, 'Two')], [item('New'), one, item('Two, again')])).toEqual([one.of, null])
    expect(sourcesOf([tried(1, 'One')], [])).toEqual([null])
  })
  test('the same words twice: the one of its number, and none when neither has it', () => {
    const [first, second]: AcceptanceLine[] = [{ text: 'Same', of: { itemId: 'i1', words: 'Same' } }, { text: 'Same', of: { itemId: 'i2', words: 'Same' } }]
    expect(sourcesOf([tried(2, 'Same')], [first, second])).toEqual([second.of])
    expect(sourcesOf([tried(9, 'Same')], [first, second])).toEqual([null])
  })
  test('a line that is of nothing stays so', () => {
    expect(sourcesOf([tried(1, 'SHOP-2 is done: Keep it')], [{ text: 'SHOP-2 is done: Keep it', of: null }])).toEqual([null])
  })
})

describe('verdictsOf', () => {
  const of = (lines: CloudRunTryLine[], cases: string[][]) => Object.fromEntries(verdictsOf(lines, cases))
  test('passes when all of its lines hold, with the sentence of each', () => {
    expect(of([tried(1, 'One'), tried(2, 'Two')], [['a', 'b'], ['a']])).toEqual({ a: { result: 'pass', comment: 'Saw 1.\n\nSaw 2.' }, b: { result: 'pass', comment: 'Saw 1.' } })
  })
  test('fails when one does not, with what is wrong alone, also when another could not be tried', () => {
    expect(of([tried(1, 'One'), tried(2, 'Two', 'does_not_hold'), tried(3, 'Three', 'could_not_try')], [['a'], ['a'], ['a']])).toEqual({ a: { result: 'fail', comment: 'Saw 2.' } })
  })
  test('gets nothing when a line could not be tried and none is wrong, or when it checks no line', () => {
    expect(of([tried(1, 'One'), tried(2, 'Two', 'could_not_try')], [['a'], ['a']])).toEqual({})
    expect(of([tried(1, 'One')], [[]])).toEqual({})
    expect(of([tried(1, 'One')], [])).toEqual({})
  })
  test('a case that is linked twice to one line counts it once', () => {
    expect(of([tried(1, 'One')], [['a', 'a']])).toEqual({ a: { result: 'pass', comment: 'Saw 1.' } })
  })
})
