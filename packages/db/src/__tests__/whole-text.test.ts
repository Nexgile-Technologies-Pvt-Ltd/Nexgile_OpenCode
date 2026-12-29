/** What becomes of half of an emoji (whole-text.ts). */
import { describe, expect, test } from 'bun:test'
import { wholeJson, wholeText, wholeValue } from '../whole-text.ts'

const HALF = '👍'.slice(0, 1)
const SECOND = '👍'.slice(1)

describe('wholeText', () => {
  test('a text that was cut ends before the emoji, and a passage starts after it', () => {
    for (const [text, expected] of [
      [`Night ${HALF}`, 'Night '],
      [`Night${HALF}…`, 'Night…'],
      [`Night${HALF} …`, 'Night …'],
      [`Night${HALF} … (cut)`, 'Night … (cut)'],
      [`Night${HALF}\nand day`, 'Night\nand day'],
      [`${SECOND} and day`, ' and day'],
      [`…${SECOND}and day${HALF}…`, '…and day…'],
      [`👍👍${HALF}`, '👍👍'],
      ['Night 👍', 'Night 👍'],
      ['', ''],
    ] as const) expect(wholeText(text)).toBe(expected)
  })

  test('in the middle of a text it is replaced, so that the parts beside it do not come together', () => {
    expect(wholeText(`java${HALF}script:alert(1)`)).toBe('java\ufffdscript:alert(1)')
    expect(wholeText(`java${SECOND}script:alert(1)`)).toBe('java\ufffdscript:alert(1)')
    expect(wholeText(`a${SECOND}${HALF}b`)).toBe('a\ufffd\ufffdb')
  })

  test('a text of nothing but a half does not become an empty one', () => {
    for (const half of [HALF, SECOND]) expect(wholeText(half)).toBe('\ufffd')
  })
})

describe('wholeValue', () => {
  test('every text of lists and plain objects; a key stays a key of its own; what is whole is the same object', () => {
    expect(wholeValue({ a: [`x${HALF}`, { [`x${HALF}`]: 1, x: 2 }], n: 1, no: null })).toEqual({ a: ['x', { 'x\ufffd': 1, x: 2 }], n: 1, no: null })
    const list = [{ name: '👍', at: new Date(0), bytes: new Uint8Array([1]) }]
    expect(wholeValue(list)).toBe(list)
  })
})

describe('wholeJson', () => {
  test('says the same as wholeValue of what was written, for every place of a half', () => {
    const parts = [HALF, SECOND, '👍', 'a', ' ', '…', '\n', '"', '\\', 'n', '\\ud83d', ':', ',']
    let seen = 0
    for (const a of parts) for (const b of parts) for (const c of parts) for (const d of ['', ...parts]) {
      const value = { v: [a + b + c + d], w: d + c }
      if (JSON.stringify(JSON.parse(wholeJson(JSON.stringify(value)))) !== JSON.stringify(wholeValue(value))) throw new Error(`${JSON.stringify(value)}: ${wholeJson(JSON.stringify(value))}, not ${JSON.stringify(wholeValue(value))}`)
      seen++
    }
    expect(seen).toBe(13 ** 3 * 14)
  })

  test('keys, pairs that another program wrote as escapes, and texts without a half stay what they are', () => {
    expect(JSON.parse(wholeJson(JSON.stringify({ [`x${HALF}`]: 1, x: 2 })))).toEqual({ 'x\ufffd': 1, x: 2 })
    expect(JSON.parse(wholeJson('["\\ud83d\\ude00", "\\uD83D\\uDE00!", "\\ud83d\\ud83d\\ude00", "a\\\\ud83d"]'))).toEqual(['😀', '😀!', '\ufffd😀', 'a\\ud83d'])
    const json = JSON.stringify({ a: '👍', b: '\\ud83d', c: 'é\u2028' })
    expect(wholeJson(json)).toBe(json)
    expect(wholeJson('12')).toBe('12')
  })
})
