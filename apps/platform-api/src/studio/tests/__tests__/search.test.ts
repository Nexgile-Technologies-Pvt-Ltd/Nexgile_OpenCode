import { describe, expect, test } from 'bun:test'
import { wordsOf } from '../search.ts'

describe('the words of a search among cases (#1663)', () => {
  test('words between any spaces, without accents and apostrophes, and nothing of nothing', () => {
    expect(wordsOf('  Café\t O’Neil\u00a0Zürich ')).toEqual([['cafe'], ['oneil'], ['zurich']])
    expect(wordsOf('ﬁn')).toEqual([['fin']])
    expect(wordsOf('GROẞ Straße Søren Łódź 2026–2027')).toEqual([['gross'], ['strasse'], ['soren'], ['lodz'], ['2026-2027']])
    for (const nothing of ['', ' \n\t ', '’', "''' ´"]) expect(wordsOf(nothing), JSON.stringify(nothing)).toEqual([])
  })
  test('a number in the forms that a case can have it in', () => {
    const forms = (word: string) => wordsOf(word)[0]!.toSorted()
    expect(forms('1200.00')).toEqual(['1200.00'])
    expect(forms('1,200.00')).toEqual(['1,200.00', '1200.00'])
    expect(forms('1.200,00')).toEqual(['1.200,00', '1200.00'])
    expect(forms('1.234.567,8')).toEqual(['1.234.567,8', '1234567.8'])
    expect(forms('-1,200')).toEqual(['-1,200', '-1.200', '-1200'])
    expect(forms('−5')).toEqual(['-5'])
  })
  test('what only looks like a number stays as it is', () => {
    for (const word of ['2027-02-15', '1,2,3x', '12,34.56', 'INV-7', '1..2', '1200.', '+49.171', '10%'])
      expect(wordsOf(word)[0], word).toContain(word.toLowerCase())
    expect(wordsOf('2027-02-15')).toEqual([['2027-02-15']])
    expect(wordsOf('12,34.56')).toEqual([['12,34.56']])
  })
  test('what JSON writes in another way is looked for as JSON has it', () => {
    expect(wordsOf('say "yes"')).toEqual([['say'], ['\\"yes\\"']])
    expect(wordsOf('sagt „ja“')).toEqual([['sagt'], ['\\"ja\\"']])
    expect(wordsOf('C:\\temp')).toEqual([['c:\\\\temp']])
    expect(wordsOf('%_*')).toEqual([['%_*']])
  })
})
