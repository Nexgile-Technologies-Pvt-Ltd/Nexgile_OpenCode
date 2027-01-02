/** How the numbers of an answer are written, and a value beside the limit that it is held against (USE-6). */
import { describe, expect, test } from 'bun:test'
import { checkOf, exactInWords, heldInWords, numberInWords, otherOf, countedOnce, lineName, unitBeside } from '../answer-words.ts'

const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ')

describe('a value beside its limit', () => {
  const as = (value: string, limit: string, unit: string | null = '%', language = 'en') => plain(heldInWords(value, limit, unit, language))
  test('is never written as if it were on the other side of it', () => {
    expect(plain(numberInWords('94.996', '%', 'en'))).toBe('95%')
    expect(as('94.996', '95')).toBe('94.996%')
    expect(as('95.004', '95')).toBe('95.004%')
    expect(as('94.999999999999', '95')).toBe('94.999999999999%')
    expect(as('94.6666666667', '95')).toBe('94.67%')
    expect(as('95', '95')).toBe('95%')
    expect(as('95.000', '95')).toBe('95%')
    expect(as('94.996', '94.997')).toBe('94.996%')
    expect(as('0.12345', '0.1232', null)).toBe('0.12345')
    expect(as('0.12345', '0.5', null)).toBe('0.123')
    expect(as('-3.001', '-3', null)).toBe('-3.001')
    expect(as('1234567.891', '1234567.89', null)).toBe('1,234,567.891')
    expect(as('412299.996', '412300', 'EUR')).toBe('€412,299.996')
    expect(as('412299.996', '400000', 'EUR')).toBe('€412,300.00')
    expect(as('1.4', '1', 'JPY')).toBe('¥1.4')
    expect(as('94.996', '95', '%', 'de')).toBe('94,996 %')
    expect(as('12345678901234567', '5', null)).toBe('12,345,678,901,234,567')
  })
  test('the limit has every digit that somebody typed', () => {
    expect(plain(exactInWords('412.125', null, 'de'))).toBe('412,125')
    expect(plain(exactInWords('95.50', '%', 'en'))).toBe('95.5%')
    expect(plain(exactInWords('95.5', 'EUR', 'en'))).toBe('€95.50')
    expect(plain(exactInWords('0.000001', null, 'en'))).toBe('0.000001')
  })
})

test('a line whose value is empty in the source has a name', () => {
  expect(['East', '', ' '].map((label) => lineName(label, (key) => key))).toEqual(['East', 'dataAnswer.emptyLine', 'dataAnswer.emptyLine'])
})
test('a word that is called like the number or the thing beside it is named once, unless it is new', () => {
  const [number, thing, word, other] = [{ kind: 'number', title: 'Turnover' }, { kind: 'thing', title: 'Customer' }, { kind: 'word', title: ' turnover' }, { kind: 'word', title: 'Region' }]
  expect(countedOnce([number, thing, word, other])).toEqual([number, thing, other])
  expect(countedOnce([number, { ...word, isNew: true as const }, other])).toHaveLength(3)
  expect(countedOnce([word, other])).toHaveLength(2)
})

test('days, hours and minutes, which a program writes in English, are in the language of whoever reads', () => {
  const beside = (language: string) => ['days', 'hours', 'minutes', 'Days', '円', 'EUR', '%', null].map((unit) => unitBeside(unit, language))
  // what a person wrote stays as it is, and a currency and a percent stand at the number itself
  expect(beside('en')).toEqual(['days', 'hours', 'minutes', 'Days', '円', null, null, null])
  expect(beside('de')).toEqual(['Tage', 'Stunden', 'Minuten', 'Days', '円', null, null, null])
  expect(beside('ja').slice(0, 3)).toEqual(['日', '時間', '分'])
  expect(beside('pt-BR').slice(0, 3)).toEqual(['dias', 'horas', 'minutos'])
})
describe('the second way of counting', () => {
  const check = (state: 'same' | 'differs' | 'none', value: string | null, sources?: string[]) => ({ state, statement: null, value, how: null, because: null, ...(sources && { sources }) })
  test('says in which other system the same was counted', () => {
    expect([checkOf(check('same', '12'), 'en'), checkOf(check('same', '12', ['CRM', 'Support']), 'de'), checkOf(check('differs', '13', ['CRM']), 'en'), checkOf(check('none', null), 'en')]).toEqual([
      { key: 'dataAnswer.check.same', values: {} }, { key: 'dataAnswer.check.sameIn', values: { sources: 'CRM und Support' } }, { key: 'dataAnswer.check.differs', values: {} }, { key: 'dataAnswer.check.none', values: {} },
    ])
  })
  test('gives its own number only where it differs', () => {
    expect([otherOf({ check: check('differs', '1300'), unit: null }, 'en'), otherOf({ check: check('differs', '1300', ['CRM']), unit: null }, 'de')]).toEqual([{ key: 'dataAnswer.other', values: { value: '1,300' } }, { key: 'dataAnswer.otherIn', values: { value: '1.300', sources: 'CRM' } }])
    for (const none of [check('same', '12', ['CRM']), check('differs', null), check('none', null)]) expect(otherOf({ check: none, unit: null }, 'en')).toBeNull()
  })
})
