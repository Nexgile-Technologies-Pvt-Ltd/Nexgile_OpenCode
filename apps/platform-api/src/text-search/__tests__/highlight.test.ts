/** LNG-2: the marks of a passage of a script without spaces are at the right characters. */
import { describe, expect, test } from 'bun:test'
import { snippetMarks } from '../../specs/search/marks.ts'
import { MARK_END, MARK_START } from '../../specs/search/marks.ts'
import { findMarks, markedSnippet } from '../highlight.ts'
import { readQuestion } from '../words.ts'

/** The snippet a person sees, and the characters marked in it. */
const shown = (text: string, typed: string) => {
  const s = snippetMarks(markedSnippet(text, readQuestion(typed).marks, MARK_START, MARK_END), 1200)
  return { text: s.text, marked: s.marks.map(([a, b]) => s.text.slice(a, b)) }
}

describe('markedSnippet', () => {
  // found as "Open Data Office": a spec found by its name showed "equirements Document: Data sets with an end date"
  test('a piece that would begin inside a word begins at the next word, and one without spaces where it did', () => {
    expect(shown('# Requirements Document: Data sets with an end date\n\n', 'end date')).toEqual({ text: 'Document: Data sets with an end date', marked: ['end', 'date'] })
    expect(shown('Short title with an end date', 'end date').text).toBe('Short title with an end date')
    // a word longer than what is shown before a mark: nothing of it, never the mark cut off
    expect(shown(`${'Donaudampfschifffahrtsgesellschaftskapitaensmuetze'.repeat(2)} end`, 'end').text).toBe('end')
    const japanese = `${'経理部は請求書を受け取り'.repeat(6)}請求書を保存する`
    expect(shown(japanese, '保存').text.endsWith('請求書を保存する')).toBe(true)
    expect([...shown(japanese, '保存').text].length).toBeGreaterThan(40)
  })

  test('marks the word inside a sentence, each time', () => {
    expect(shown('経理部は請求書を受け取り、請求書を十年間保存する。', '請求書')).toEqual({ text: '経理部は請求書を受け取り、請求書を十年間保存する。', marked: ['請求書', '請求書'] })
  })

  test('marks each noun of a typed sentence, one character, and a Latin word beside Japanese', () => {
    expect(shown('請求書は保存期間が過ぎるまでAPIで参照できる。', '請求書の保存期間').marked).toEqual(['請求書', '保存期間'])
    expect(shown('消費税と所得税', '税').marked).toEqual(['税', '税'])
    expect(shown('APIの設定。APIs と api', 'api').marked).toEqual(['API', 'api'])
  })

  test('half-width text is marked at its own characters, and emoji do not move a mark', () => {
    expect(shown('😀😀ﾃﾞｰﾀを消す', 'データ').marked).toEqual(['ﾃﾞｰﾀ'])
    expect(shown('番号ＲＥ－１７です', 'RE').marked).toEqual(['ＲＥ'])
    expect(shown('𠮷野家の𠮷', '𠮷野').marked).toEqual(['𠮷野'])
  })

  test('a word with a soft hyphen, letters written apart or joined letters is marked whole, at its own characters', () => {
    expect(shown('Data re\u00ADtention is ten years.', 'retention').marked).toEqual(['re\u00ADtention'])
    expect(shown('Die U\u0308bersicht der Gro\u0308ßen', 'Übersicht Größen').marked).toEqual(['U\u0308bersicht', 'Gro\u0308ßen'])
    expect(shown('Please con\uFB01rm ERR\u20114711.', 'confirm ERR-4711').marked).toEqual(['con\uFB01rm', 'ERR', '4711'])
    expect(shown('Data re\u00ADtention', 'tention').marked).toEqual([])
  })

  test('a match far into the text is shown from its sentence, and two far apart as two pieces', () => {
    const filler = '本書は手順を定める。'.repeat(40)
    const one = shown(`${filler}請求書は十年間保存する。${filler}`, '請求書')
    expect(one.text.startsWith('請求書は十年間保存する。')).toBe(true)
    expect(one.marked).toEqual(['請求書'])
    const two = shown(`請求書。${filler}請求書。${filler}請求書。`, '請求書')
    expect(two.text.split(' … ')).toHaveLength(2)
    expect(two.marked).toEqual(['請求書', '請求書'])
  })

  test('nothing to mark: the beginning of the text; a mark is never cut in two', () => {
    expect(shown('経理部の規則', 'invoice')).toEqual({ text: '経理部の規則', marked: [] })
    expect(shown('', '税')).toEqual({ text: '', marked: [] })
    const long = '請'.repeat(300)
    expect(shown(long, '請'.repeat(4)).marked.join('').length % 4).toBe(0)
  })

  test('overlapping words are one mark', () => {
    expect(findMarks('保存期間', { words: [], runs: ['保存', '存期間'] })).toEqual([[0, 4]])
  })
})
