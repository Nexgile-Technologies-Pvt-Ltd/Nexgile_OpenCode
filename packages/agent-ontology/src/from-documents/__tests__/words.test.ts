import { describe, expect, test } from 'bun:test'
import { amountsIn } from '../amounts.ts'
import { cutAt, daysIn, unclearIn } from '../words.ts'
import { PROCEDURES } from '../../../bench/procedures.ts'

describe('words that leave open what holds', () => {
  test.each([
    ['Refunds are usually paid at once.', 'usually'], ['In general, old customers get more.', 'In general'], ['The price is as agreed.', 'as agreed'], ['It is done as soon as possible.', 'as soon as possible'], ['Send it if necessary.', 'if necessary'],
    ['Ein Mietwagen wird in der Regel genommen.', 'in der Regel'], ['Nach Absprache mit der Leitung.', 'Nach Absprache'], ['Er antwortet zeitnah.', 'zeitnah'], ['ggf. entscheidet die Leitung', 'ggf.'], ['It costs about 500 euros.', 'about'], ['Es kostet ca. 500 Euro.', 'ca.'], ['within a reasonable time', 'within a reasonable time'],
  ])('%s', (sentence, words) => { expect(unclearIn(sentence)).toBe(words) })

  test('a sentence that is clear has none', () => {
    for (const sentence of ['The general manager decides about 500 cases.', 'Customer service decides about 100 euros.', 'Die Regel gilt für alle.', 'The rule holds.', 'Send it at once.', 'Das ist grundverschieden.', 'The team lead decides about it.']) expect([sentence, unclearIn(sentence)]).toEqual([sentence, null])
  })

  test('in the ten procedures: each planted sentence has one, and no right rule has', () => {
    for (const { rules, unclear = [] } of PROCEDURES) {
      expect(unclear.filter((sentence) => unclearIn(sentence) === null)).toEqual([])
      expect(rules.map(({ quote }) => quote).filter((quote) => unclearIn(quote) !== null)).toEqual([])
    }
  })
})

describe('on which side of a limit the limit itself is', () => {
  const cuts = (sentence: string, language: 'de' | 'en' = 'en') => amountsIn(sentence, language).filter((one) => !one.article).map((amount) => cutAt(sentence, amount))
  test.each([
    ['more than 500 euros', 'above'], ['above 500 euros', 'above'], ['up to 500 euros', 'above'], ['at most 500 euros', 'above'], ['not more than 500 euros', 'above'], ['within 5 days', 'above'], ['not older than 90 days', 'above'], ['above EUR 5,000.00', 'above'],
    ['less than 500 euros', 'below'], ['at least 500 euros', 'below'], ['From 100 euros on, ask', 'below'], ['20 euros or more', 'below'], ['younger than 1 year', 'below'], ['below 100 EUR', 'below'], ['Manager approves up to: 5,000', 'above'],
    ['bis 1.000 Euro', 'above'], ['bis zu 1.000 Euro', 'above'], ['mehr als 1.000 Euro', 'above'], ['über 2.500 EUR', 'above'], ['höchstens 120 Euro', 'above'], ['spätestens 14 Tage', 'above'], ['innerhalb von zwei Arbeitstagen', 'above'],
    ['Ab EUR 5.000,00 ist', 'below'], ['mindestens zwei Prozent', 'below'], ['unter 50 Euro', 'below'], ['between 100 and 500 euros', 'open open'], ['zwischen 100 und 500 Euro', 'open open'],
    ['A new customer starts with a limit of 5k', 'null'], ['three written offers are needed', 'null'], ['für 30 Tage', 'null'],
  ])('%s', (sentence, cut) => { expect(cuts(sentence, /[äöü]|bis|Euro\b|ab /.test(sentence) ? 'de' : 'en').join(' ')).toBe(cut === 'null' ? '' : cut) })

  test('every limit in the lists of the ten procedures is read on the right side', () => {
    const wrong: string[] = []
    for (const { rules, language } of PROCEDURES) for (const { quote, bounds = [] } of rules) for (const bound of bounds) {
      if (quote.startsWith('|') && !quote.includes('bis')) continue
      const [is, value] = bound.split(' ')
      const amount = amountsIn(quote, language).find((one) => one.value === value && !one.article)!
      const cut = cutAt(quote, amount)
      if (cut !== null && cut !== (is === 'more' || is === 'at_most' ? 'above' : 'below')) wrong.push(`${bound}: ${quote}`)
      if (cut === null) wrong.push(`nothing for ${bound}: ${quote}`)
    }
    // "Dafür hat sie fünf Arbeitstage Zeit": nothing in it says whether the fifth day counts
    expect(wrong).toEqual(['nothing for at_most 5 working_days: Dafür hat sie fünf Arbeitstage Zeit.'])
  })
})

test('days in the forms of two languages', () => {
  expect([...daysIn('valid from 1 March 2026 until 2027-02-28, or March 5th, 2026')].sort()).toEqual(['2026-03-01', '2026-03-05', '2027-02-28'])
  expect([...daysIn('Stand: 1. Februar 2026, gültig ab 01.07.2026')].sort()).toEqual(['2026-02-01', '2026-07-01'])
  expect([...daysIn('03/04/2026, 31.02.2026, version 1.2.3, may 2026')]).toEqual([])
})
test('days in other languages', () => {
  expect([...daysIn('En vigueur depuis le 1er avril 2026, mis à jour le 3 août 2026')].sort()).toEqual(['2026-04-01', '2026-08-03'])
  expect([...daysIn('Vigente desde el 1 de abril de 2026; em vigor desde 1º de maio de 2026; in vigore dal 2 giugno 2026')].sort()).toEqual(['2026-04-01', '2026-05-01', '2026-06-02'])
  expect([...daysIn('2026年4月1日施行、2026 年 5 月 2 日、2026년 6월 3일')].sort()).toEqual(['2026-04-01', '2026-05-02', '2026-06-03'])
  expect([...daysIn('2026年4月, 4月1日, 2026年2月30日')]).toEqual([])
})
