import { describe, expect, test } from 'bun:test'
import { comparing, type Held, heldIn, type Said, typedNumber, valueIn } from '../same.ts'

const TEXT: Held = { sort: 'text', currency: null, zone: null }
const NUMBER: Held = { ...TEXT, sort: 'number' }
const DAY: Held = { ...TEXT, sort: 'day' }
const TIME: Held = { ...TEXT, sort: 'time' }
const FLAG: Held = { ...TEXT, sort: 'flag' }
const texts = comparing(TEXT, TEXT)
/** The same in both directions, because nobody knows which part is looked at first. */
const said = (one: string, other: string): Said => { const there = texts(one, other); expect(texts(other, one)).toBe(there); return there }

/** Fifty pairs of two systems that say two things. Counted as spelling, each of them would be lost. */
const REAL: ReadonlyArray<readonly [string, string]> = [
  ['Berlin', 'Hamburg'], ['Frankfurt am Main', 'Frankfurt (Oder)'], ['Nordwerk Handels GmbH', 'Nordwerk GmbH'], ['Nordwerk Handels GmbH', 'Nordwerk Handels GmbH (neu)'], ['Nordwerk GmbH', 'Nordwerk AG'],
  ['Meier', 'Meyer'], ['Müller', 'Möller'], ['Bauer', 'Baur'], ['Schmidt', 'Schmitt'], ['Hafenstraße 12', 'Hafenstraße 21'], ['Hafenstraße 12', 'Hafenstraße 12 a'], ['Hafenstraße 1, 11', 'Hafenstraße 11, 1'],
  ['Hafenstraße 12', 'Hafenweg 12'], ['Hauptplatz 3', 'Hauptstraße 3'], ['20457', '20475'], ['20457', 'D-20457 Hamburg'], ['10115', '1011'], ['DE', 'FR'], ['Germany', 'France'], ['DE', 'Delaware'],
  ['A-', 'A+'], ['A-', 'A'], ['AA', 'AA+'], ['C', 'C++'], ['C#', 'C'], ['10 %', '10'], ['10 €', '10 $'], ['-5', '5'], ['1.5', '15'], ['1/11', '11/1'],
  ['a.berg@example.test', 'aberg@example.test'], ['anna@example.test', 'anna@example.org'], ['https://nordwerk.test', 'https://nordwerk.test/shop'], ['+49 40 1234 711', '+49 40 1234 712'], ['040 1234711', '030 1234711'],
  ['C-004711', 'C-004712'], ['C-4711', 'D-4711'], ['4711', '47110'], ['Anna Berg', 'Berg, Jan'], ['Anna Berg', 'Anna Berg-Lind'], ['Retail', 'Hotels'], ['North', 'South'], ['open', 'closed'],
  ['Q1', 'Q2'], ['2026', '2027'], ['yes', 'no'], ['東京', '大阪'], ['الرياض', 'جدة'], ['30 days', '14 days'], ['net 30', 'net 30, 2 % cash'],
]
/** And fifty of them that say one thing in two ways. */
const SPELLED: ReadonlyArray<readonly [string, string]> = [
  ['Berlin', 'BERLIN'], ['Nordwerk Handels GmbH', 'NORDWERK HANDELS GMBH'], ['Nordwerk  Handels GmbH', 'Nordwerk Handels GmbH'], ['Nordwerk Handels-GmbH', 'Nordwerk Handels GmbH'], ['NordWerk', 'Nord Werk'],
  ['Hafenstraße 12', 'Hafenstr. 12'], ['Hafen-Straße 12', 'Hafenstrasse 12'], ['Hafenstr.12', 'Hafenstr. 12'], ['Lange Straße 3', 'Lange Str. 3'], ['Hauptplatz 3', 'Hauptpl. 3'], ['12 High Street', '12 High St.'], ['5 Park Avenue', '5 Park Ave'],
  ['Hafenstraße 12 a', 'Hafenstraße 12A'], ['ul. Długa 5', 'Ul. Dluga 5'], ['Müller', 'Mueller'], ['Müller', 'Muller'], ['MÜLLER', 'mueller'], ['Weiß', 'Weiss'], ['Gebäude', 'Gebaeude'], ['Łódź', 'Lodz'],
  ['Café Noir', 'Cafe Noir'], ["O'Brien", 'OBrien'], ["O'Brien", 'O’Brien'], ['"Nordwerk"', 'Nordwerk'], ['Nordwerk, GmbH', 'Nordwerk GmbH'], ['GmbH & Co. KG', 'GmbH und Co KG'], ['Nordwerk & Söhne', 'Nordwerk und Soehne'], ['Nordwerk Limited', 'Nordwerk Ltd.'],
  ['Nordwerk Gesellschaft mit beschränkter Haftung', 'Nordwerk GmbH'], ['Nordwerk Sp. z o.o.', 'NORDWERK SP. Z O.O.'], ['DE', 'Germany'], ['DE', 'Deutschland'], ['Germany', 'Deutschland'], ['GB', 'United Kingdom'], ['US', 'USA'], ['fr', 'FR'],
  ['+49 40 1234 711', '040 1234711'], ['+49 (0)40 1234-711', '0049 40 1234711'], ['040/12 34-711', '040 1234 711'], ['Anna.Berg@Example.test', 'anna.berg@example.test'], ['https://www.nordwerk.test/', 'nordwerk.test'], ['www.nordwerk.test', 'nordwerk.test'],
  ['0000004711', '4711'], ['01067', '1067'], ['C-4711', 'c4711'], ['C 4711', 'C-4711'], ['Frankfurt (Main)', 'Frankfurt Main'], ['North', 'N'], ['Ｎordwerk', 'Nordwerk'], ['Παπαδόπουλος', 'ΠΑΠΑΔΟΠΟΥΛΟΣ'],
]

describe('two texts', () => {
  test('all of 50 real differences are found', () => {
    expect(REAL).toHaveLength(50)
    expect(REAL.filter(([one, other]) => said(one, other) !== 'different')).toEqual([])
  })
  test('none of 50 that are only written in two ways counts as a real one', () => {
    expect(SPELLED).toHaveLength(50)
    expect(SPELLED.filter(([one, other]) => said(one, other) !== 'spelling')).toEqual([])
  })
  test('the same sign by sign, also when a letter with its accent is made of two signs', () => {
    expect([said('Berlin', 'Berlin'), said('Müller', 'Müller'.normalize('NFD')), said('😀', '😀')]).toEqual(['same', 'same', 'same'])
    // signs in which there is no letter and no number say nothing that could be the same
    expect([said('!!', '??'), said('😀', '😃')]).toEqual(['different', 'different'])
  })
  test('words that somebody wrote to do harm are texts as all others', () => {
    for (const bad of ["O'Brien; DROP TABLE accounts; --", '<img src=x onerror=alert(1)>', '=SUM(1,1)*2', '${person.email}', '\u202Etrhek', '__proto__', 'constructor']) {
      expect(said(bad, bad)).toBe('same')
      expect(said(bad, 'Nordwerk')).toBe('different')
    }
    expect(said('constructor', 'toString')).toBe('different')
  })
  test('a text of 50,000 letters is compared in no time', () => {
    const long = 'Hafenstraße 12 '.repeat(3_500)
    const begun = performance.now()
    expect([texts(long, `${long}x`), texts(long, long.toUpperCase().replaceAll('STRASSE', 'STRASSE')), texts(long, long.replaceAll(' ', '  '))]).toEqual(['different', 'different', 'spelling'])
    expect(performance.now() - begun).toBeLessThan(200)
  })
})

describe('what is no value', () => {
  test('empty, blanks, and what people type into a field that has to be filled', () => {
    for (const text of [null, undefined, '', '   ', '\u00a0', '-', '--', '?', 'n/a', 'N.A.', 'unknown', 'Unbekannt', 'k.A.', 'NULL']) expect(valueIn(text, 'text')).toBeNull()
  })
  test('a zero, a day of 1900 and 9999, and a word that only looks like none are values', () => {
    for (const text of ['0', 'none', 'Test customer', 'A-', '+', '10 %', 'Nanterre']) expect(valueIn(text, 'text')).toBe(text)
    expect([valueIn('0', 'number'), valueIn('1900-01-01', 'day'), valueIn('9999-12-31', 'day'), valueIn('false', 'flag'), valueIn('', 'number')]).toEqual(['0', '1900-01-01', '9999-12-31', 'false', null])
  })
})

describe('numbers', () => {
  const numbers = comparing(NUMBER, NUMBER)
  test('by their value, with all of their digits', () => {
    expect([numbers('12.50', '12.5'), numbers('0', '-0.00'), numbers('12345678901234567890123456789012345678', '12345678901234567890123456789012345679'), numbers('1', '10')]).toEqual(['same', 'same', 'different', 'different'])
  })
  test('amounts in two currencies are neither the same nor another one', () => {
    const money = comparing({ ...NUMBER, currency: 'EUR' }, { ...NUMBER, currency: 'USD' })
    expect([money('100', '100'), money('100', '110'), comparing({ ...NUMBER, currency: 'EUR' }, { ...NUMBER, currency: 'eur' })('100', '110')]).toEqual(['apart', 'apart', 'different'])
    // the currency of a row comes before the one of the field
    expect([numbers('100', '100', ['EUR', 'USD']), numbers('100', '100.0', ['EUR', 'EUR']), numbers('100', '100.0', [null, 'EUR']), money('1', '2', ['USD', null])]).toEqual(['apart', 'same', 'same', 'different'])
  })
  test('quantities in two units are neither the same nor another one, and one unit has several names', () => {
    const inUnits = { ...NUMBER, isInUnits: true as const }
    const pieces = comparing({ ...inUnits, currency: 'ST' }, { ...inUnits, currency: 'pcs' })
    expect([pieces('100', '100.0'), pieces('100', '110'), pieces('100', '100', ['KGM', null]), comparing(inUnits, inUnits)('100', '100', ['mW', 'MW'])]).toEqual(['same', 'different', 'apart', 'apart'])
  })
  test('one that somebody typed as a text', () => {
    const typed = comparing(NUMBER, TEXT)
    expect([typed('1234.5', '1.234,50 €'), typed('1234.5', '1,234.50'), typed('12000', '12 000 EUR'), typed('1234.5', '1234.6'), typed('5', 'five')]).toEqual(['spelling', 'spelling', 'spelling', 'different', 'different'])
    // one thousand and more, or one and a bit: nobody knows
    expect([typedNumber('1,234'), typedNumber('1.234'), typedNumber('1.234.567'), typedNumber('1,5'), typedNumber('12-3'), typedNumber('')]).toEqual([null, null, '1234567', '1.5', null, null])
    expect(comparing(TEXT, NUMBER)('1.234,50', '1234.5')).toBe('spelling')
  })
})

describe('days and times', () => {
  const BERLIN = { ...TIME, zone: 'Europe/Berlin' }
  test('a day is another one by a single day', () => {
    const days = comparing(DAY, DAY)
    expect([days('2026-03-01', '2026-03-01'), days('2026-03-01', '2026-03-02'), days('1900-01-01', '2026-03-01')]).toEqual(['same', 'different', 'different'])
  })
  test('one moment by two clocks is the same, in summer and in winter', () => {
    const times = comparing(BERLIN, TIME)
    expect([times('2026-07-01 10:00', '2026-07-01 08:00'), times('2026-01-01 00:30', '2025-12-31 23:30'), times('2026-07-01 10:00', '2026-07-01 08:01')]).toEqual(['same', 'same', 'different'])
  })
  test('a time that one of them keeps by another clock than it says is only written in another way', () => {
    const times = comparing(BERLIN, TIME)
    expect([times('2026-07-01 10:00', '2026-07-01 10:00'), times('2026-07-01 08:00', '2026-07-01 10:00')]).toEqual(['same', 'spelling'])
    // an hour that no clock explains
    expect([times('2026-07-01 10:00', '2026-07-01 09:00'), comparing(TIME, TIME)('2026-07-01 10:00', '2026-07-01 11:00')]).toEqual(['different', 'different'])
  })
  test('a day and a time of it', () => {
    const both = comparing(DAY, BERLIN)
    expect([both('2026-03-01', '2026-03-01 23:30'), both('2026-02-28', '2026-03-01 00:30'), both('2026-02-27', '2026-03-01 00:30'), both('2026-03-02', '2026-03-01 12:00')]).toEqual(['same', 'spelling', 'different', 'different'])
    expect(comparing(BERLIN, DAY)('2026-03-01 00:30', '2026-02-28')).toBe('spelling')
  })
  test('a day that somebody typed', () => {
    const typed = comparing(DAY, TEXT)
    expect([typed('2020-03-01', '01.03.2020'), typed('2020-03-01', '3/1/2020'), typed('2020-03-01', '2020-03-01T00:00:00Z'), typed('2020-03-01', '02.03.2020'), typed('2020-03-01', 'March')]).toEqual(['spelling', 'spelling', 'spelling', 'different', 'different'])
  })
})

test('yes and no, as each system writes them', () => {
  expect([comparing(FLAG, FLAG)('true', 'false'), comparing(FLAG, TEXT)('true', 'X'), comparing(FLAG, TEXT)('true', 'nein'), comparing(FLAG, NUMBER)('false', '0'), comparing(FLAG, TEXT)('true', 'maybe')]).toEqual(['different', 'spelling', 'different', 'spelling', 'different'])
  expect([comparing(DAY, NUMBER)('2026-03-01', '5'), comparing(NUMBER, TIME)('5', '2026-03-01 10:00')]).toEqual(['different', 'different'])
})

test('what a field of the map holds', () => {
  expect(heldIn({ type: 'string', format: 'decimal', currency: 'EUR' }, 'Europe/Berlin')).toEqual({ sort: 'number', currency: 'EUR', zone: 'Europe/Berlin' })
  expect([heldIn({ type: 'string' }, null)?.sort, heldIn({ type: 'integer' }, null)?.sort, heldIn({ type: 'boolean' }, null)?.sort, heldIn({ type: 'string', format: 'date' }, null)?.sort, heldIn({ type: 'string', format: 'date-time' }, null)?.sort]).toEqual(['text', 'number', 'flag', 'day', 'time'])
  expect(heldIn({ type: 'array', items: { type: 'string' } }, null)).toBeNull()
  expect([heldIn({ type: 'integer', unit: 'kg' }, null), heldIn({ type: 'string', format: 'decimal', unit_field: 'uom' }, null)]).toEqual([{ sort: 'number', currency: 'kg', isInUnits: true, zone: null }, { sort: 'number', currency: null, isInUnits: true, zone: null }])
  // the unit or the currency stands in another table
  expect([heldIn({ type: 'integer', unit_field: 'material.unit' }, null), heldIn({ type: 'string', format: 'decimal', currency_field: 'order.currency' }, null)]).toEqual([null, null])
})
