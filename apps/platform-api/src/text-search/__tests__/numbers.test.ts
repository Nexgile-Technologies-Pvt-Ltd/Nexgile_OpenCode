/** A number of thousands is one word however it is written (`numbers.ts`). */
import { describe, expect, test } from 'bun:test'
import { snippetOf } from '../../knowledge/snippet.ts'
import { findMarks } from '../highlight.ts'
import { foldNumbers, numberWays } from '../numbers.ts'
import { readQuestion } from '../words.ts'

describe('numbers of thousands', () => {
  test('each way of writing asks for the same three', () => {
    const ways = { plain: '1200', apart: '1,200', point: '1.200' }
    for (const typed of ['1200', '1,200', '1.200', "1'200", '1’200', '1 200', '1\u00A0200', '1\u202F200']) expect(numberWays(typed)).toEqual(ways)
    expect(numberWays('1.234.567')).toEqual({ plain: '1234567', apart: '1,234,567', point: '1.234.567' })
    expect(numberWays('(12000)')?.apart).toBe('(12,000)')
  })

  test('what only looks like one stays as it is', () => {
    for (const typed of ['200', '1.5', '0.125', 'v2.100', 'v1200', '2026-12-24', 'REQ-1200', '1,20', '1,2000', '1,200,30', '10.0.0.100', '192.168.1.100', '1.200,50', '3.14159', '/v/1200', '0800', '1234567890123']) {
      expect({ typed, ways: numberWays(typed) }).toEqual({ typed, ways: null })
    }
  })

  test('a question asks for each way, with its other words', () => {
    const words = (typed: string) => readQuestion(typed).groups.map((g) => g.words)
    expect(words('limit 1,200 calls')).toEqual(['limit 1200 calls', 'limit "1,200" calls', 'limit 1.200 calls'])
    expect(words('"at most 1200 calls"')).toEqual(['"at most 1200 calls"', '"at most 1,200 calls"', '"at most 1.200 calls"'])
    expect(words('1200 or 1,5')).toEqual(['1200', '"1,200"', '1.200', '1,5'])
    expect(readQuestion('1200 -draft').groups.map((g) => g.not)).toEqual([['draft'], ['draft'], ['draft']])
  })

  test('a hit marks the number as the text writes it, and no part of another number', () => {
    const marked = (typed: string, text: string) => findMarks(text, readQuestion(typed).marks).map(([from, to]) => text.slice(from, to))
    expect(marked('1,200', 'At most 1200 of 1 to 200')).toEqual(['1200'])
    expect(marked('1200', 'At most 1,200 or 1.200')).toEqual(['1,200', '1.200'])
  })

  test('a long passage shows the place of the number', () => {
    const text = `${'The lab has many rules for its machines and its people. '.repeat(20)}A run must never send more than 1200 requests a second. ${'Ask the lab before a test. '.repeat(20)}`
    expect(snippetOf(text, 200, 'what is the 1,200 cap')).toContain('1200 requests')
    expect(snippetOf(text.replace('1200', '1,200'), 200, 'what is the 1200 cap')).toContain('1,200 requests')
    expect(foldNumbers('1,200 and 0.125 and 3.5')).toBe('1200 and 0.125 and 3.5')
  })
})
