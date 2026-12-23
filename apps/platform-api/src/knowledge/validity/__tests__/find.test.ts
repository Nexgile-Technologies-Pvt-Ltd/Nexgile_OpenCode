/** TRC-4: the days a text says it holds from and until, in English and German. */
import { describe, expect, test } from 'bun:test'
import { findDays, findDaysOfPassage, readDay } from '../find.ts'

const inText = (text: string) => {
  const found = findDays('Rules.pdf', text)
  return found && [found.from, found.to]
}

describe('readDay', () => {
  test.each([
    ['2027-07-01', '2027-07-01'],
    ['2027/07/01', '2027-07-01'],
    ['1 July 2027', '2027-07-01'],
    ['1st of July 2027', '2027-07-01'],
    ['July 1st, 2027', '2027-07-01'],
    ['Jul 1, 2027', '2027-07-01'],
    ['1. Juli 2027', '2027-07-01'],
    ['01.07.2027', '2027-07-01'],
    ['1.7.27', '2027-07-01'],
    ['3. März 2028', '2028-03-03'],
    ['2 August 2027', '2027-08-02'],
    ['31/12/2027', '2027-12-31'],
    ['12/31/2027', '2027-12-31'],
    ['05/05/2027', '2027-05-05'],
    // a leap day is one only in a leap year
    ['29 February 2028', '2028-02-29'],
    ['29 February 2027', null],
    ['29.02.2100', null],
    ['31 June 2027', null],
    // the third of April, or the fourth of March
    ['03/04/2027', null],
    ['1 July 1827', null],
  ])('%s', (text, day) => {
    expect(readDay(text, 'from')).toBe(day)
    expect(readDay(text, 'to')).toBe(day)
  })

  test('a month without a day is its first or its last day', () => {
    expect(readDay('July 2027', 'from')).toBe('2027-07-01')
    expect(readDay('February 2028', 'to')).toBe('2028-02-29')
    expect(readDay('Februar 2027', 'to')).toBe('2027-02-28')
  })
})

describe('findDays: the first page of a file', () => {
  test.each([
    ['Valid from 1 July 2027', '2027-07-01', null],
    ['**Valid from:** 2027-07-01', '2027-07-01', null],
    ['Effective date: July 1, 2027', '2027-07-01', null],
    ['This policy is effective as of 1 July 2027.', '2027-07-01', null],
    ['These terms come into force on 1 July 2027 for all customers.', '2027-07-01', null],
    ['The new rates apply with effect from 1st July 2027.', '2027-07-01', null],
    ['Gültig ab 01.07.2027', '2027-07-01', null],
    ['Diese Richtlinie tritt am 1. Juli 2027 in Kraft.', '2027-07-01', null],
    ['Mit Wirkung vom 1. Juli 2027 gilt Folgendes', '2027-07-01', null],
    ['Valid until 30 June 2027', null, '2027-06-30'],
    ['Expiry date: 2027-06-30', null, '2027-06-30'],
    ['Diese Fassung gilt noch bis zum 30. Juni 2027.', null, '2027-06-30'],
    ['Sie tritt mit Ablauf des 30. Juni 2027 außer Kraft.', null, '2027-06-30'],
    // out of force on 1 July: the last day is the one before
    ['Diese Richtlinie tritt am 1. Juli 2027 außer Kraft.', null, '2027-06-30'],
    ['Valid from 1 January 2027 to 31 December 2027', '2027-01-01', '2027-12-31'],
    ['Validity: 01.01.2027 – 31.12.2027', '2027-01-01', '2027-12-31'],
    ['Gültig vom 1. Januar 2027 bis zum 31. Dezember 2027', '2027-01-01', '2027-12-31'],
    ['Valid from 1 January 2027.\n\nIt is valid until 31 December 2027.', '2027-01-01', '2027-12-31'],
    ['| Document | Valid from | Valid until |\n|---|---|---|\n| Refunds | 2027-01-01 | 2027-12-31 |', '2027-01-01', '2027-12-31'],
    ['| Valid from | 2027-01-01 |\n|---|---|\n| Owner | Finance |\n| Version | 3 |', '2027-01-01', null],
    ['Valid from July 2027', '2027-07-01', null],
  ])('%s', (text, from, to) => {
    expect(inText(text)).toEqual([from, to])
  })

  test.each([
    'Refunds are paid within 5 days.',
    // a day without words for it
    'Printed on 1 July 2027. Version of 3 May 2027.',
    // from when what is not said
    'We moved to Berlin from 1 July 2027.',
    'This version is not valid until 1 July 2027.',
    'Diese Preise sind nicht mehr gültig ab 1. Juli 2027.',
    // a list of rates says nothing of the file
    'Rate A: valid from 1 July 2027. Rate B: valid from 1 August 2027.',
    '| Rate | Valid from |\n|---|---|\n| 5 | 2026-01-01 |\n| 2 | 2027-07-01 |',
    'Valid from 03/04/2027',
    // its end is before its start
    'Valid from 1 July 2027, valid until 1 June 2027.',
    'Valid from 31 June 2027',
    '',
  ])('nothing: %s', (text) => {
    expect(inText(text)).toBeNull()
  })

  test('keeps the words that say it, without the marks around them, and at most 200 characters', () => {
    expect(findDays('a.md', '# Refunds\n\n**Valid from:** 1 July 2027 until 31 December 2027.')?.words).toBe('Valid from: 1 July 2027 until 31 December 2027')
    expect(findDays('a.md', 'Valid from 1 January 2027.\n\nIt is valid until 31 December 2027.')?.words).toBe('Valid from 1 January 2027 … valid until 31 December 2027')
  })

  test("reads the file's name when the text names nothing", () => {
    expect(findDays('Price_list_valid_from_2027-07-01.pdf', 'Prices')).toEqual({ from: '2027-07-01', to: null, words: 'valid from 2027-07-01' })
    expect(findDays('Preisliste gueltig bis 30.06.2027.docx', 'Preise')?.to).toBe('2027-06-30')
    expect(findDays('valid from 2027-07-01.pdf', 'Valid from 1 August 2027')?.from).toBe('2027-08-01')
    // several in the text: the name does not decide between them
    expect(findDays('valid from 2027-07-01.pdf', 'Valid from 1 August 2027. Valid from 1 May 2027.')).toBeNull()
  })

  test('a long text is read in a moment', () => {
    const started = performance.now()
    findDays('a.md', 'valid from the '.repeat(2_000) + '1 '.repeat(5_000))
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})

describe('findDaysOfPassage: the words a requirement quotes', () => {
  test.each([
    ['From 1 July 2027 refunds are paid within 2 days.', '2027-07-01', null],
    ['Until 30 June 2027 refunds are paid within 5 days.', null, '2027-06-30'],
    ['Ab dem 1. Juli 2027 beträgt die Frist 2 Tage.', '2027-07-01', null],
    ['Die Frist von 5 Tagen gilt bis 30.06.2027.', null, '2027-06-30'],
    ['Between January and June, from 1 January 2027 to 30 June 2027, 5 days are allowed.', '2027-01-01', '2027-06-30'],
    ['Die Übergangsregel läuft am 30. Juni 2027 aus.', null, '2027-06-30'],
  ])('%s', (quote, from, to) => {
    const found = findDaysOfPassage(quote)
    expect(found && [found.from, found.to]).toEqual([from, to])
  })

  test('nothing where no day stands, or two that begin', () => {
    expect(findDaysOfPassage('Refunds are paid within 5 days from the day of the return.')).toBeNull()
    expect(findDaysOfPassage('5 days from 1 January 2027, 2 days from 1 July 2027')).toBeNull()
  })
})
