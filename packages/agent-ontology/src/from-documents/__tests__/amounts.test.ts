import { describe, expect, test } from 'bun:test'
import { processorTime } from '../../__tests__/processor-time.ts'
import { amountsIn, currenciesIn, plainNumber } from '../amounts.ts'

/** "5000 EUR" for each number of the text, without the articles. */
const said = (text: string, language: 'de' | 'en' | null = null) => amountsIn(text, language).filter((one) => !one.article).map(({ value, unit, unsure }) => `${value}${unit ? ` ${unit}` : ''}${unsure ? ' ?' : ''}`)

describe('one amount in many forms', () => {
  test.each([
    '5k EUR', '5K €', '€5k', '5k€', '5 k€', 'EUR 5.000,00', 'EUR 5,000.00', '5.000 €', '5,000 euros', "5'000 EUR", '5 000 EUR', '5\u202F000 €', '5000,- €', '5.000,-- EUR', '5 T€', '5 TEUR', 'TEUR 5', 'T€ 5', '5 Tsd. €', '5 Tsd €',
    'five thousand euros', 'fünftausend Euro', 'fünf tausend Euro', '5 thousand euros', '€ 5,000', 'EUR5000', '5000EUR', 'five\nthousand euros',
  ])('%s', (text) => {
    expect(said(text)).toEqual(['5000 EUR'])
    expect(said(`Above ${text}, the head decides.`)).toEqual(['5000 EUR'])
  })

  test.each([
    ['2,500 euros', '2500 EUR'], ['0,30 Euro je Kilometer', '0.3 EUR'], ['6,90 euros', '6.9 EUR'], ['1.234.567,89 €', '1234567.89 EUR'], ['£1,234,567', '1234567 GBP'], ['1.5m €', '1500000 EUR'], ['2,5 Mio. €', '2500000 EUR'],
    ['$ 40', '40 USD'], ['150,000 PLN', '150000 PLN'], ['CHF 1\'200.50', '1200.5 CHF'], ['half a million euros', '500000 EUR'], ['zweieinhalb Millionen Euro', '2500000 EUR'], ['fifty thousand euros', '50000 EUR'], ['zehntausend Euro', '10000 EUR'],
    ['two hundred and fifty thousand pounds', '250000 GBP'], ['zweihundertfünfzigtausend Euro', '250000 EUR'], ['one hundred and twenty-five euros', '125 EUR'], ['fünfundzwanzig Euro', '25 EUR'], ['dreissig Franken', '30 CHF'],
    ['eintausendzweihundertvierunddreißig Euro', '1234 EUR'],
  ])('%s', (text, amount) => { expect(said(text)[0]).toBe(amount) })
})

describe('an amount below zero', () => {
  test.each(['-500 euros', '\u2212500,00 \u20ac', '-\u20ac500', '\u20ac-500.00', 'EUR -500.00', 'EUR \u2212500', '500,00- EUR', '-0.5k \u20ac'])('%s', (text) => {
    expect(said(text)).toEqual(['-500 EUR'])
    expect(amountsIn(`Below ${text}, the head decides.`).filter((one) => !one.article).map((one) => one.text)).toEqual([text])
  })
  test.each(['10-500 euros', 'INV-500', '500,- \u20ac', '- 500 euros', 'a 500-euro voucher'])('%s has no minus', (text) => { expect(said(text).join()).not.toContain('-') })
  test('nothing below zero is zero', () => { expect(said('-0.00 EUR')).toEqual(['0 EUR']) })
})

describe('what stands beside a number', () => {
  test.each([
    ['within 30 days after delivery', '30 days'], ['within five working days', '5 working_days'], ['innerhalb von zwei Arbeitstagen', '2 working_days'], ['spätestens 14 Tage nach', '14 days'], ['at most 40 percent', '40 percent'], ['um höchstens 2 %', '2 percent'], ['mindestens zwei Prozent Skonto', '2 percent'],
    ['within 24 hours', '24 hours'], ['mehr als vier Stunden', '4 hours'], ['twelve months', '12 months'], ['older than two years', '2 years'], ['zehn Jahre', '10 years'], ['more than 25 kg', '25 kg'], ['a 3-day trip', '3 days'], ['more than twice in', '2'], ['three written offers', '3'], ['two\n  weeks', '2 weeks'],
  ])('%s', (text, amount) => { expect(said(text)).toEqual([amount]) })

  test('"one hour" and "einer Stunde" are one of them, and an article is marked, because it often says nothing', () => {
    expect(said('within one hour')).toEqual(['1 hours'])
    expect(amountsIn('innerhalb einer Stunde')).toMatchObject([{ value: '1', unit: 'hours', article: true }])
    expect(amountsIn('a request')).toMatchObject([{ value: '1', unit: null, article: true }])
    expect(said('a hundred euros')).toEqual(['100 EUR'])
  })

  test('the words of an amount begin at its currency', () => {
    expect(amountsIn('Above EUR 5.000,00 or €20 or 7 $, ask.').map(({ text }) => text)).toEqual(['EUR 5.000,00', '€20', '7 $'])
    expect(amountsIn('(EUR 5)').map(({ from, to }) => [from, to])).toEqual([[1, 6]])
  })

  test('several of them keep their order', () => {
    expect(said('Class A gets an answer within 3 working days, class B within ten working days and class C within 20 working days.')).toEqual(['3 working_days', '10 working_days', '20 working_days'])
    expect(said('höchstens 80 Prozent der Kosten und nicht mehr als 2 Tsd. €')).toEqual(['80 percent', '2000 EUR'])
  })
})

describe('a point or a comma that can be read in two ways', () => {
  test('three digits behind it are thousands for money, and for anything else the language decides', () => {
    expect(said('1.250 €', 'en')).toEqual(['1250 EUR'])
    expect(said('1.250 kg', 'de')).toEqual(['1250 kg'])
    expect(said('1.250 kg', 'en')).toEqual(['1.25 kg'])
    expect(said('1,250 kg', 'en')).toEqual(['1250 kg'])
    expect(said('1,250 kg', 'de')).toEqual(['1.25 kg'])
    expect(said('1.250 kg')).toEqual(['1250 kg ?'])
    expect(said('0.125 kg')).toEqual(['0.125 kg'])
    expect(said('12.5 %')).toEqual(['12.5 percent'])
  })
  test('what is no number is none', () => {
    expect(said('see QA15, R4 and shelf R9')).toEqual([])
    expect(said('1.23.456,7.8')).toEqual([])
    expect(said('')).toEqual([])
    expect(said('Everyone stands, but someone sleeps often, and the tent is new.')).toEqual([])
    expect(said('Niemand eintritt, keiner vereint; das Hundertwasserhaus steht.')).toEqual([])
  })
})

test('the currencies of a text, also without a number', () => {
  expect([...currenciesIn('| Country | Currency |\n| Poland | PLN |')]).toEqual(['PLN'])
  expect([...currenciesIn('50 £ or 60 €')].sort()).toEqual(['EUR', 'GBP'])
  expect([...currenciesIn('the european neuro team')]).toEqual([])
})

test('zeros that say nothing are gone', () => {
  expect(['5000.00', '05000', '0.30', '0', '00', '100'].map(plainNumber)).toEqual(['5000', '5000', '0.3', '0', '0', '100'])
})

test('a long text of numbers takes no time that a person notices', () => {
  const started = processorTime()
  amountsIn('one hundred and '.repeat(20_000))
  amountsIn('1.'.repeat(50_000))
  amountsIn('1 000 '.repeat(30_000))
  expect(processorTime() - started).toBeLessThan(5_000)
})
