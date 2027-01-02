import { describe, expect, test } from 'bun:test'
import en from '../../../../shared/src/i18n/locales/en.json'
import { asTyped, bothWays, numberProblemWords, readTypedNumber } from '../typed-number'

const is = (typed: string, options?: { isWhole?: boolean }) => { const read = readTypedNumber(typed, options); return read.is === 'number' ? read.text : read.is }

describe('a number that a person types', () => {
  test.each([
    ['2,50', '2.50'], ['2.50', '2.50'], ['0,50', '0.50'], ['.5', '0.5'], [',5', '0.5'], ['2.', '2'], ['2,', '2'], ['007', '7'], [' 12 ', '12'], ['+3', '3'],
    ['0,500', '0.500'], ['0.125', '0.125'], ['1234,567', '1234.567'], ['1,2345', '1.2345'],
    ['1,234.50', '1234.50'], ['1.234,50', '1234.50'], ['1 234,5', '1234.5'], ['1\u202f234,500', '1234.500'], ["1'234.5", '1234.5'], ['1’234’567', '1234567'],
    ['1,234,567', '1234567'], ['1.234.567', '1234567'], ['12,34,567', '1234567'], ['12,34,567.8', '1234567.8'], ['1 500', '1500'],
    ['２，５', '2.5'], ['٢٫٥', '2.5'], ['١٬٢٣٤٫٥', '1234.5'], ['१२', '12'], ['-2,5', '-2.5'], ['−3', '-3'], ['500,00-', '-500.00'], ['1.234,50 −', '-1234.50'], ['0,00-', '0.00'], ['-0', '0'], ['\u200e12\u200e', '12'],
  ])('%p is %p', (typed, text) => expect(is(typed)).toBe(text))

  test.each(['1,500', '1.500', '12,000', '999.999', '-1,500', '１，５００', '1,000'])('%p can be read in two ways', (typed) => {
    expect(is(typed)).toBe('two_ways')
    expect(is(typed, { isWhole: true })).toBe('two_ways')
  })
  test.each(['', ' ', '\u00a0', '\u200e'])('%p is nothing', (typed) => expect(is(typed)).toBe('empty'))
  test.each(['1e', '1e3', '5-', '-', '+', '.', ',', 'abc', '2,5 %', '$3', '1,23,45', '1,2,3', '1.2.3', '1,234,56', '1 2', '2 50', '1,234 567', '1.234.567.89', '1..2', '12:30', '0x10', 'Infinity', 'NaN', '٣x', '9'.repeat(400), '1\n2'])(
    '%p is no number', (typed) => expect(is(typed)).toBe('no_number'))

  test('a whole number', () => {
    expect(['2,5', '2.5', '0,5', '1,2345'].map((typed) => is(typed, { isWhole: true }))).toEqual(['not_whole', 'not_whole', 'not_whole', 'not_whole'])
    expect(['2', '2,0', '2.00', '1,234,567', '1 500'].map((typed) => readTypedNumber(typed, { isWhole: true }))).toEqual([
      { is: 'number', value: 2, text: '2' }, { is: 'number', value: 2, text: '2.0' }, { is: 'number', value: 2, text: '2.00' }, { is: 'number', value: 1234567, text: '1234567' }, { is: 'number', value: 1500, text: '1500' },
    ])
  })

  test('both ways, each so that it is read in one', () => {
    expect(['1,500', '1.500', '12,345', '1,000', '１，５００'].map(bothWays)).toEqual([
      { large: '1500', small: '1,5' }, { large: '1500', small: '1.5' }, { large: '12345', small: '12,3450' }, { large: '1000', small: '1' }, { large: '1500', small: '1,5' },
    ])
    for (const typed of ['1,500', '12.345', '999,001', '1,050']) for (const way of Object.values(bothWays(typed))) expect(readTypedNumber(way).is).toBe('number')
  })

  test('a number for a field is read again as the same', () => {
    expect([1.125, 2.5, 1000, 0.125, '12.345', -1.5, -1.125, 1234.567].map((value) => asTyped(value))).toEqual(['1.1250', '2.5', '1000', '0.125', '12.3450', '-1.5', '-1.1250', '1234.567'])
    for (const value of [1.125, 999.001, 1000, 0.001, -1.125]) expect(readTypedNumber(asTyped(value))).toMatchObject({ is: 'number', value })
  })

  test('a number that a field opens with is written as the language does, and is read as the same one', () => {
    expect([2.5, 1500, 0.5, 1_234_567.25, 1e-7].map((n) => asTyped(n, 'de'))).toEqual(['2,5', '1500', '0,5', '1234567,25', '0,0000001'])
    expect([asTyped(1.125, 'en'), asTyped('12.500', 'fr'), asTyped('123456789012.123456', 'en'), asTyped(2.5, '')]).toEqual(['1.1250', '12,5000', '123456789012.123456', '2.5'])
    for (const language of ['en', 'de', 'fr', 'es', 'it', 'pt-BR', 'ja', 'ko', 'zh-Hans', 'sv', 'ar', 'de-CH']) {
      for (const n of [0, 0.01, 0.125, 1.125, 12.345, 999.999, 1000, 1234.567, 100_000, -2.5, 1e12]) expect([language, n, readTypedNumber(asTyped(n, language))]).toMatchObject([language, n, { is: 'number', value: n }])
    }
  })

  test('the sentence about what is wrong', () => {
    const said = (...given: Parameters<typeof numberProblemWords>) => {
      const { key, values } = numberProblemWords(...given)
      return Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{{${name}}}`, value), (en as Record<string, string>)[key]!)
    }
    expect([
      said('two_ways', ' 1,500 '), said('two_ways', '1.500', { isWhole: true }), said('no_number', '1e'), said('not_whole', '2,5'), said('range', '400', { least: 1, most: 100 }),
      said('range', '0', { least: 1000, format: (value) => value.toLocaleString('en') }), said('range', '9', { most: 5 }),
    ]).toEqual([
      '“1,500” can be read in two ways. Write 1500 or 1,5.', '“1.500” can be read in two ways. Write 1500, without a sign between the digits.', '“1e” is not a number.', '“2,5” is not a whole number.',
      'Write a number from 1 to 100.', 'Write 1,000 or more.', 'Write 5 or less.',
    ])
  })
})
