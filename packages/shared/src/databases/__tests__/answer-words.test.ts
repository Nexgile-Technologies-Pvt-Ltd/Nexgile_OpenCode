/** How the numbers of an answer are written, and a value beside the limit that it is held against (USE-6). */
import { describe, expect, test } from 'bun:test'
import type { AnswerCard } from '../answer.ts'
import { checkOf, exactInWords, heldInWords, numberInWords, otherOf, countedOnce, lineName, namesOfLine, unitBeside, withNames } from '../answer-words.ts'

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
test('days of the week and months are called what people call them, in the language of whoever reads, and the card that is kept has the number', () => {
  const card = (of: 'weekday' | 'month_of_year' | 'quarter_of_year' | undefined, labels: string[], more: object = {}) => ({ period: null, change: null, points: { ...(of && { of }), labels, series: [{ name: '', values: labels.map(() => '1') }], isCut: false }, ...more })
  const names = (...given: Parameters<typeof card>) => withNames(card(...given), 'en').points.labels
  expect(names('weekday', ['1', '6', '7', '0', '8', '', 'x'])).toEqual(['Monday', 'Saturday', 'Sunday', '0', '8', '', 'x'])
  expect(names('month_of_year', ['1', '2', '12', '13'])).toEqual(['January', 'February', 'December', '13'])
  expect(names('quarter_of_year', ['1', '4', '5'])).toEqual(['Q1', 'Q4', '5'])
  expect(names(undefined, ['1', '2'])).toEqual(['1', '2'])
  expect([withNames(card('weekday', ['1']), 'de').points.labels, withNames(card('month_of_year', ['3']), 'ja').points.labels]).toEqual([['Montag'], ['3月']])
  const kept = card('weekday', ['5', '1'], { period: '1', change: { percent: 5, value: '9', label: '5' } })
  const before = structuredClone(kept)
  const shown = withNames(kept, 'en')
  expect(shown).toMatchObject({ period: 'Monday', change: { label: 'Friday', value: '9' } })
  expect([kept, shown.points.of, withNames(shown, 'de')]).toEqual([before, undefined, shown])
  const both: Pick<AnswerCard, 'points'> = { points: { seriesOf: 'weekday', labels: ['1'], series: [{ name: '2', values: ['1'] }], isCut: false } }
  expect(withNames(both, 'en').points).toEqual({ labels: ['1'], series: [{ name: 'Tuesday', values: ['1'] }], isCut: false })
  expect(withNames({ points: null }, 'en')).toEqual({ points: null })
  expect(namesOfLine('1', 'weekday')).toEqual(expect.arrayContaining(['1', 'Monday', 'Mon', 'Montag', 'lundi']))
  expect(namesOfLine('1', undefined)).toEqual(['1'])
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
test('cents that nobody divided by 100 are called so, in the language of whoever reads', () => {
  expect(['en', 'de', 'fr', 'es', 'it', 'pt-BR', 'ja', 'ko', 'zh-Hans'].map((language) => unitBeside('cents', language))).toEqual(['cents', 'Cent', 'centimes', 'céntimos', 'centesimi', 'centavos', 'セント', '센트', '分'])
  // "minutes" in Chinese are another word, and a unit that a person wrote stays
  expect([unitBeside('minutes', 'zh-Hans'), unitBeside('Rappen', 'de'), unitBeside('Cents', 'de')]).toEqual(['分钟', 'Rappen', 'Cents'])
  expect(plain(numberInWords('11414244', 'cents', 'de'))).toBe('11.414.244')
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
