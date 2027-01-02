import { describe, expect, test } from 'bun:test'
import { caseDaysIn, caseDaysOfText, saidNumbersIn } from '../index.ts'

const days = (value: unknown, of?: string): string => caseDaysIn(value, { of }).map(({ kind, day, ids }) => `${kind} ${day}${ids.length > 0 ? ` of ${ids.join(', ')}` : ''}`).join('; ') || 'nothing'

describe('of which day the thing of a case is, in the record of a system', () => {
  test.each([
    [[{ orderId: 4711, orderDate: '2026-12-28', dueDate: '2027-01-28' }], 'order 2026-12-28 of 4711'],
    [{ orders: [{ order_number: 'A-4711', created_at: '2026-12-28T10:30:00', delivered_at: '2027-01-03', total: '49.00' }] }, 'order 2026-12-28 of A-4711'],
    [{ order: { id: 'A1', date: '2026-12-28' } }, 'order 2026-12-28 of A1'],
    [{ Bestelldatum: '2026-12-28', Lieferdatum: '2027-01-03' }, 'order 2026-12-28'], [{ kaufdatum: '2026-12-28' }, 'purchase 2026-12-28'], [{ purchased_on: '2026-12-28' }, 'purchase 2026-12-28'], [{ ordered: '2026-12-28' }, 'order 2026-12-28'],
    [{ date_commande: '2026-12-28' }, 'order 2026-12-28'], [{ fecha_pedido: '2026-12-28' }, 'order 2026-12-28'], [{ data_ordine: '2026-12-28' }, 'order 2026-12-28'], [{ besteldatum: '2026-12-28' }, 'order 2026-12-28'],
    [{ data_zamówienia: '2026-12-28' }, 'order 2026-12-28'], [{ dataCompra: '2026-12-28' }, 'purchase 2026-12-28'], [{ contractSignedOn: '2026-12-28' }, 'contract 2026-12-28'], [{ booked_at: '2026-12-28' }, 'booking 2026-12-28'],
    [{ travel_date: '2026-12-28' }, 'trip 2026-12-28'], [{ belegdatum: '2026-12-28' }, 'expense 2026-12-28'], [{ incident_date: '2026-12-28' }, 'damage 2026-12-28'], [{ schadentag: '2026-12-28' }, 'damage 2026-12-28'],
    [{ VBELN: '0000004711', AUDAT: '20261228', AEDAT: '20270102' }, 'order 2026-12-28'],
  ])('%j', (value, expected) => expect(days(value)).toBe(expected))

  test('the number of an order can stand in a field with its name', () => {
  expect(days({ orders: [{ order: '4711', ordered_on: '2026-12-28' }, { order: 4712, ordered_on: '2027-01-02' }] })).toBe('order 2026-12-28 of 4711; order 2027-01-02 of 4712')
  expect(days({ order: 'two lanterns', ordered_on: '2026-12-28' })).toBe('order 2026-12-28')
  expect(days({ order: '2026-12-28', ordered_on: '2026-12-28' })).not.toContain(' of ')
})

test('"created_at" is the day of the order only in an order', () => {
    expect(days({ id: 7, created_at: '2026-12-28' }, 'order')).toBe('order 2026-12-28 of 7')
    expect(days({ id: 7, created_at: '2026-12-28', order_number: 'A-4711' }, 'ticket')).toBe('nothing')
    expect(days({ id: 7, created_at: '2026-12-28' })).toBe('nothing')
  })

  test.each([
    [{ order_due_date: '2027-01-28' }], [{ order_updated_at: '2027-01-02' }], [{ contract_end_date: '2027-12-31' }], [{ delivery_date: '2027-01-03' }], [{ paid_at: '2027-01-03' }], [{ birthday: '1980-05-03' }], [{ order: '4711' }], [{ order_date: 'soon' }], [{ order_date: null }], [[]], ['2026-12-28'], [null],
    [{ booking_confirmed_at: '2027-01-03' }], [{ order_returned_on: '2027-01-03' }], [{ bestellung_geliefert_am: '2027-01-03' }],
  ])('another day is none: %j', (value) => expect(days(value)).toBe('nothing'))

  test('a moment is on the day on which it is there', () => {
    const value = { ordered_at: '2026-12-31T23:30:00Z' }
    expect(caseDaysIn(value, { dayOfMoment: () => '2027-01-01' })[0]!.day).toBe('2027-01-01')
  })

  test('a list of a hundred thousand rows is read only at its beginning', () => {
    const begun = performance.now()
    expect(caseDaysIn(Array.from({ length: 100_000 }, (_, id) => ({ id, ordered_at: '2026-12-28' }))).length).toBeLessThan(600)
    expect(performance.now() - begun).toBeLessThan(1_000)
  })
})

describe('of which day it is, in a letter', () => {
  const inLetter = (text: string): string => caseDaysOfText(text, '2027-01-20').map(({ kind, day }) => `${kind} ${day}`).join('; ') || 'nothing'
  test.each([
    ['I ordered a lamp on 28 December and it arrived on 3 January.'], ['It arrived on 3 January, I ordered it on 28 December.'], ['My order of 28/12/2026'], ['Meine Bestellung vom 28.12.2026 möchte ich zurückgeben.'], ['Ich habe am 28. Dezember eine Lampe bestellt.'],
    ['Ma commande du 28 décembre est arrivée le 3 janvier.'], ['Ho ordinato la lampada il 28 dicembre.'], ['Mi pedido del 28 de diciembre'], ['Ik heb op 28 december een lamp besteld.'], ['Encomendei o candeeiro em 28 de dezembro.'], ['Zamówiłam lampę 28 grudnia 2026.'],
  ])('an order: %s', (text) => expect(inLetter(text)).toBe('order 2026-12-28'))
  test.each([
    ['Die Lampe, die ich am 28.12. gekauft habe, kam am 3.1. an.', 'purchase 2026-12-28'], ['J’ai acheté la lampe le 28 décembre 2026.', 'purchase 2026-12-28'], ['Compré la lámpara el 28 de diciembre.', 'purchase 2026-12-28'],
    ['I signed the contract on 12 March 2025.', 'contract 2025-03-12'], ['Wir haben am 2. November das Zimmer gebucht.', 'booking 2026-11-02'],
  ])('%s', (text, expected) => expect(inLetter(text)).toBe(expected))
  test.each([['My order came on 3 January.'], ['Please deliver my order by 28 January.'], ['I was born on 3 May 1980 and ordered a lamp.'], ['I will order it on 28 January 2027.'], ['Die Bestellung wurde am 3.1. geliefert.'], ['My order 4711 is late.'], ['I ordered a lamp on 28 December 1999.']])('nothing: %s', (text) => expect(inLetter(text)).toBe('nothing'))
})

describe('the numbers that say what somebody gets', () => {
  const keys = (text: string): string[] => saidNumbersIn(text).map(({ words }) => words)
  test('with what they count, as they are written', () => {
    expect(keys('Within 14 days, EUR 4.90 or 20 % of € 12, a 30-day period, 2 Wochen')).toEqual(['14 days', 'EUR 4.90', '20 %', '€ 12', '30-day', '2 Wochen'])
    expect(keys('Order 4711, page 14, 3 lamps, on 14 January at 14:00')).toEqual([])
  })
  test('the same one in each way', () => {
    const [weeks, short, money] = ['2 weeks', '14-tägige Frist', '4,90 €'].map((text) => saidNumbersIn(text)[0]!.keys)
    expect(weeks).toContain('14 day')
    expect(short).toContain('14 day')
    expect(saidNumbersIn('EUR 4.90')[0]!.keys.some((key) => money!.includes(key))).toBe(true)
  })
})
