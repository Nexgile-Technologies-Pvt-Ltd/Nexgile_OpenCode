/** PRV-2 (#2477): a known answer as somebody types it, and how it is read: a wrong reading would call a right answer wrong, every time. */
import { describe, expect, test } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { MapQuestion } from '@nexgile/platform-client'
import { cameWords, cardWords, knownWords, numberWords, readNumber, readRows, rowsText, typedWords, whyWords } from '../known'

setupI18n()
const { t } = i18n

describe('a number', () => {
  test.each([
    ['0', '0'], ['240', '240'], [' 240 ', '240'], ['+240', '240'], ['-3', '-3'], ['−3', '-3'], ['1234.5', '1234.5'], ['1,234', '1234'], ['1,234.50', '1234.50'], ['1,234,567', '1234567'], ['1,234,567.89', '1234567.89'],
    // with both signs the last one is the one for the digits behind it, in every language
    ['1.234,50', '1234.50'], ['1.234.567,89', '1234567.89'], ['1.234.567', '1234567'],
    // groups of a Swiss, a French and a program
    ["1'234'567.5", '1234567.5'], ['1’234', '1234'], ['1\u202f234,5', '1234.5'], ['1 234 567', '1234567'],
    ['1.5', '1.5'], ['1,5', '1.5'], ['0,123', '0.123'], ['0.123', '0.123'], ['007', '7'], ['12,3456', '12.3456'],
    // what a Japanese keyboard writes
    ['１２３４', '1234'],
  ])('%p is %p in English', (typed, is) => expect(readNumber(typed, 'en')).toBe(is))

  test('one sign alone is read as the language means it', () => {
    expect([readNumber('1.234', 'en'), readNumber('1,234', 'en')]).toEqual(['1.234', '1234'])
    expect([readNumber('1.234', 'de'), readNumber('1,234', 'de')]).toEqual(['1234', '1.234'])
    expect([readNumber('12.5', 'de'), readNumber('12.345', 'de'), readNumber('1234.567', 'de')]).toEqual(['12.5', '12345', '1234.567'])
  })

  test.each(['', ' ', '-', 'twelve', '12 %', '€12', '1e5', '1,23,4', '1.23.4', '1,234.5.6', '12,34,567', '1,2345.6', '.5', '5-', '--5', '1/2', '0x10', '1'.repeat(41), `1.${'2'.repeat(13)}`])('%p is no number', (typed) => expect(readNumber(typed, 'en')).toBeNull())

  test('what is shown, and what stands in the field again, is the same number in each language', () => {
    for (const language of ['en', 'de', 'fr', 'es', 'it', 'ja', 'ko', 'pt-BR', 'zh-Hans']) {
      for (const value of ['0', '-3', '1234', '1.234', '1234.50', '42483535.19', '0.123', '12345.678', '9007199254740993.12']) {
        expect([language, value, readNumber(typedWords(value, language), language)]).toEqual([language, value, value])
        expect([language, value, readNumber(numberWords(value, language), language)]).toEqual([language, value, value])
      }
    }
  })
})

describe('rows', () => {
  test('one in a line, or two columns of a spreadsheet', () => {
    expect(readRows('Germany: 1,200\n\nFrance;850\nSpain\t12.5\nItaly = 3\nA | 4\nPortugal 7\n', 'en')).toEqual({
      rows: [{ label: 'Germany', is: '1200' }, { label: 'France', is: '850' }, { label: 'Spain', is: '12.5' }, { label: 'Italy', is: '3' }, { label: 'A', is: '4' }, { label: 'Portugal', is: '7' }], wrong: null,
    })
  })
  test('a name may have a colon, a number or nothing in it', () => {
    expect(readRows('L-20: blue: 4\n2026: 5\n: 6\nQ1 2026: 1 234', 'en').rows).toEqual([{ label: 'L-20: blue', is: '4' }, { label: '2026', is: '5' }, { label: '', is: '6' }, { label: 'Q1 2026', is: '1234' }])
  })
  test('the first line that is no row is named', () => {
    expect(readRows('Germany: 1\nFrance\nSpain: x', 'en')).toMatchObject({ wrong: 2 })
    expect(readRows('Germany: 1\n\nFrance: many', 'en').wrong).toBe(3)
    // "Berlin 1" with 234, or Berlin with 1234: nobody can say
    expect(readRows('Berlin 1 234', 'en').wrong).toBe(1)
    expect(readRows(`${'x'.repeat(201)}: 1`, 'en').wrong).toBe(1)
  })
  test('one more than there can be is refused, and nothing is no row', () => {
    const hundred = Array.from({ length: 100 }, (_, at) => `C${at}: ${at}`).join('\n')
    expect(readRows(hundred, 'en')).toMatchObject({ wrong: null, rows: { length: 100 } })
    expect(readRows(`${hundred}\nC: 1`, 'en')).toMatchObject({ wrong: 101 })
    expect(readRows(' \n', 'en')).toEqual({ rows: [], wrong: null })
  })
  test('they stand in the field again as they were', () => {
    const rows = [{ label: 'Germany: north', is: '1234.5' }, { label: '', is: '-2' }]
    expect(readRows(rowsText(rows), 'en').rows).toEqual(rows)
  })
})

describe('in words', () => {
  const last = (over: Partial<NonNullable<MapQuestion['last']>>): MapQuestion['last'] => ({ verdict: 'right', isWarned: false, why: null, at: '2027-01-01T10:00:00.000Z', isOld: false, hasAnswer: true, isWorse: false, ...over })
  const number = { kind: 'number', is: '4.10', also: ['5'] } as const
  const none = { kind: 'none' } as const

  test('what is known', () => {
    expect(knownWords({ ...number, also: [] }, t)).toBe('4.10')
    expect(knownWords(number as never, t)).toBe('4.10 (also right: 5)')
    expect(knownWords({ kind: 'rows', ranked: false, rows: [{ label: 'a', is: '1' }] }, t)).toBe('1 row')
    expect(knownWords(none, t)).toBe('cannot be answered')
    expect(knownWords({ kind: 'page', page: { id: 'x', title: 'Customers' } }, t)).toBe('Customers')
    expect(knownWords({ kind: 'page', page: null }, t)).toBe('The kept answer is gone')
  })
  test('what came out says no number that nobody counted', () => {
    expect(cameWords({ known: number as never, last: null }, t)).toBe('–')
    expect(cameWords({ known: number as never, last: last({}) }, t)).toBe('4.10')
    expect(cameWords({ known: none, last: last({}) }, t)).toBe('refused')
    expect(cameWords({ known: { kind: 'page', page: null }, last: last({}) }, t)).toBe('the same')
    expect(cameWords({ known: number as never, last: last({ verdict: 'wrong' }) }, t)).toBe('another answer')
    expect(cameWords({ known: number as never, last: last({ verdict: 'open' }) }, t)).toBe('no answer')
  })
  test('every reason has a sentence', () => {
    for (const why of ['which', 'meaning', 'missing', 'future', 'hidden', 'list', 'reason', 'change', 'other', 'unsure', 'stopped', 'no_right', 'known', 'away', 'limit'] as const) {
      expect(whyWords({ known: number as never, last: last({ verdict: 'open', why }) }, t)).not.toContain('companyMap.')
    }
    expect(whyWords({ known: number as never, last: last({ verdict: 'open' }) }, t)).toBe(t('companyMap.quality.why.none'))
    expect(whyWords({ known: none, last: last({ verdict: 'wrong' }) }, t)).toBe(t('companyMap.quality.why.number'))
    expect(whyWords({ known: number as never, last: last({ verdict: 'wrong', isWarned: true }) }, t)).toBe(t('companyMap.quality.why.warned'))
  })
  test('what was counted now', () => {
    expect(cardWords({ value: '557896.6', unit: 'EUR', points: null }, t)).toBe('€557,896.60')
    expect(cardWords({ value: null, unit: null, points: { labels: ['a', 'b'], series: [], isCut: false } }, t)).toBe('2 rows')
  })
})

test('a sign that turns a line around is not part of a name', () => {
  expect(readRows('\u202ENorth\u202C; 12', 'en')).toEqual({ rows: [{ label: 'North', is: '12' }], wrong: null })
})
