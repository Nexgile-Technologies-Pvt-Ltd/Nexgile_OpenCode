/** How the numbers of an answer are written, and a value beside the limit that it is held against (USE-6). */
import { describe, expect, test } from 'bun:test'
import type { AnswerCard } from '../answer.ts'
import { checkOf, exactInWords, heldInWords, numberInWords, otherOf, countedOnce, lineName, namesOfLine, periodInWords, unitBeside, untilInWords, withNames } from '../answer-words.ts'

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
  expect(['East', '', ' ', 'East · 2026-08', ' · 2026-04'].map((label) => lineName(label, (key) => key))).toEqual(['East', 'dataAnswer.emptyLine', 'dataAnswer.emptyLine', 'East · 2026-08', 'dataAnswer.emptyLine · 2026-04'])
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
describe('the time of a card, as an agent writes it', () => {
  const said = (period: string, language = 'en') => plain(periodInWords(period, language)).replaceAll('\u2009', ' ')
  test('days stand there as the language of the reader writes them', () => {
    expect([said('2026-12-01 to 2026-12-31'), said('2026-12-01 to 2026-12-31', 'zh-Hans'), said('2026-12-01〜2026-12-31', 'ja'), said('2026-12', 'ko'), said('2026-12', 'de')]).toEqual(['December 2026', '2026年12月', '2026年12月', '2026년 12월', 'Dezember 2026'])
    expect([said('2026-01-01 to 2026-12-31', 'de'), said('2024-02-01 – 2024-02-29'), said('2026-12-26', 'ja')]).toEqual(['2026', 'February 2024', '2026/12/26'])
    expect([said('2026-10-05 ~ 2027-01-02', 'de'), said('2026-12-01 to 2026-12-30')]).toEqual(['05.10.2026 – 02.01.2027', 'Dec 1 – 30, 2026'])
  })
  test('words beside them stay, and so does what is no day', () => {
    expect([said('2026-12-01 to 2026-12-31 (지난달)', 'ko'), said('2026-12-01 to 2026-12-31, without returns'), said('최근 90일(2026-10-05 ~ 2027-01-02)', 'ko')]).toEqual(['2026년 12월 (지난달)', 'December 2026, without returns', '최근 90일(2026. 10. 5. ~ 2027. 1. 2.)'])
    for (const text of ['28 December to 3 January', '2026年11月1日至11月30日', '2026-12-31 to 2026-12-01', '2026-02-30', '2026-13', '2026-12-26 04:15 UTC', 'B-2026-12-26', '2026-12-26-7', '12', '']) expect(said(text)).toBe(text)
  })
  test('up to when the data goes', () => {
    for (const text of ['2026-12-26', 'up to 2026-12-26', 'the newest 下单日期 in the data is 2026-12-26', 'The latest order was of 2026-12-26']) expect([text, untilInWords(text, 'zh-Hans')]).toEqual([text, '2026年12月26日'])
    expect([untilInWords('주문 데이터 2026-12-26까지', 'ko'), untilInWords('only orders up to 2026-12-26', 'de'), untilInWords('up to 2026-12-26, returns not looked at', 'en')]).toEqual(['주문 데이터 2026. 12. 26.까지', 'only orders up to 26.12.2026', 'up to Dec 26, 2026, returns not looked at'])
    for (const text of ['today 6:00', '2027-01-02 03:17 UTC']) expect(untilInWords(text, 'zh-Hans')).toBe(text)
  })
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
