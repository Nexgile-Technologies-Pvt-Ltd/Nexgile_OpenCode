/** SPC-14: a `ts_headline` snippet as plain text and ranges (no database). */
import { describe, expect, test } from 'bun:test'
import { MARK_END as E, MARK_START as S, snippetMarks, TAG_BREAK as B } from '../marks.ts'

const marked = (s: { text: string; marks: Array<[number, number]> }) => s.marks.map(([a, b]) => s.text.slice(a, b))

describe('snippet marks', () => {
  test('the marks become ranges of the text, in UTF-16 code units, and the characters go', () => {
    const s = snippetMarks(`SHALL ${S}lock${E} the account … ${S}Lockouts${E} last`, 500)
    expect(s.text).toBe('SHALL lock the account … Lockouts last')
    expect(s.marks).toEqual([
      [6, 10],
      [25, 33],
    ])
    expect(marked(s)).toEqual(['lock', 'Lockouts'])
  })

  test('HTML stays the characters it is; only ranges are added', () => {
    const s = snippetMarks(`The ${S}lockout${E} page shows <img src=x onerror=alert(1)> as text`, 500)
    expect(s.text).toBe('The lockout page shows <img src=x onerror=alert(1)> as text')
    expect(marked(s)).toEqual(['lockout'])
  })

  test("the indexer's U+E002 after each < goes, and the ranges count without it", () => {
    const s = snippetMarks(`Uses <${B}${S}DatePicker${E}> and List<${B}Order>; <${B}b onmouseover="x">${S}bold${E}<${B}/b>`, 500)
    expect(s.text).toBe('Uses <DatePicker> and List<Order>; <b onmouseover="x">bold</b>')
    expect(marked(s)).toEqual(['DatePicker', 'bold'])
  })

  test('white space becomes one space, and a mark after a line break starts after the space', () => {
    const s = snippetMarks(`Acceptance\n\n1. ${S}Lockout${E}\tafter  five`, 500)
    expect(s.text).toBe('Acceptance 1. Lockout after five')
    expect(marked(s)).toEqual(['Lockout'])
    const t = snippetMarks(`one\n${S}two${E}`, 500)
    expect(marked(t)).toEqual(['two'])
  })

  test('emoji and other scripts: ranges count UTF-16 code units', () => {
    const s = snippetMarks(`😀 ${S}Größe${E} 日本 ${S}ログイン${E}`, 500)
    expect(marked(s)).toEqual(['Größe', 'ログイン'])
    expect(s.marks[0]).toEqual([3, 8])
  })

  test('cut to the limit with an ellipsis, never inside a surrogate pair, keeping only whole marks', () => {
    const s = snippetMarks(`${S}aa${E} ${'😀'.repeat(10)} ${S}bb${E}`, 8)
    expect(s.text.length).toBeLessThanOrEqual(8)
    expect(s.text.endsWith('…')).toBe(true)
    expect(/[\uD800-\uDBFF]…$/.test(s.text)).toBe(false)
    expect(marked(s)).toEqual(['aa'])
  })

  test('unpaired or empty marks are dropped', () => {
    expect(snippetMarks(`a ${E}b ${S}c`, 50)).toEqual({ text: 'a b c', marks: [] })
    expect(snippetMarks(`a ${S}${E} b`, 50)).toEqual({ text: 'a b', marks: [] })
    expect(snippetMarks('', 50)).toEqual({ text: '', marks: [] })
  })
})
