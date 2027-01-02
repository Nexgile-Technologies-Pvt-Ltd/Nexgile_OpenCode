/** The words of a time and of a list on a Mac, made those of the other systems (scripts/test-times.ts). */
import { describe, expect, test } from 'bun:test'
import { listAsElsewhere, timeAsElsewhere, unitAsElsewhere } from '../test-times'

const AT = new Date('2027-04-30T00:00:00Z')
const DAY: Intl.DateTimeFormatOptions = { day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' }
const time = (locale: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { ...DAY, ...options })
const medium = (locale: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Berlin' })

describe('a time', () => {
  // the words of a Mac are those of the run 53078293332
  const SAID: Array<[mac: string, elsewhere: string, format: Intl.DateTimeFormat]> = [
    ['30 Apr 2027 at 02:00', '30 Apr 2027, 02:00', medium('en-GB')],
    ['Apr 30, 2027 at 2:00 AM', 'Apr 30, 2027, 2:00 AM', medium('en-US')],
    ['30 Apr at 02:00', '30 Apr, 02:00', time('en-GB', { month: 'short' })],
    ['Fri, 30 Apr at 02:00', 'Fri, 30 Apr, 02:00', time('en-GB', { weekday: 'short', month: 'short' })],
    ['30.04.2027 um 02:00', '30.04.2027, 02:00', medium('de')],
  ]
  test.each(SAID)('"%s" is "%s"', (mac, elsewhere, format) => {
    expect(timeAsElsewhere(mac, format.resolvedOptions())).toBe(elsewhere)
    // and what this system says stays as it is, or is the same on a Mac
    expect(timeAsElsewhere(elsewhere, format.resolvedOptions())).toBe(elsewhere)
    expect(format.format(AT).replace(/[\u00a0\u202f]/g, ' ').replace('Fri 30', 'Fri, 30')).toBe(elsewhere)
  })
  test('with the whole name of its month keeps its word, and so does every other text', () => {
    for (const format of [time('en-GB', { month: 'long' }), new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short' }), new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeStyle: 'short' })]) {
      expect(timeAsElsewhere('30 April 2027 at 02:00', format.resolvedOptions())).toBe('30 April 2027 at 02:00')
    }
    expect(timeAsElsewhere('30 avr. 2027 à 02:00', medium('fr').resolvedOptions())).toBe('30 avr. 2027 à 02:00')
    expect(timeAsElsewhere('02:00 at night', medium('en').resolvedOptions())).toBe('02:00 at night')
  })
  test('from one to another has both', () => {
    expect(timeAsElsewhere('30 Apr 2027 at 02:00 – 1 May 2027 at 00:10', medium('en-GB').resolvedOptions())).toBe('30 Apr 2027, 02:00 – 1 May 2027, 00:10')
  })
})

test('a German list of two things that needs no joining word has a comma; every other list stays', () => {
  const german = new Intl.ListFormat('de', { type: 'unit' })
  expect(listAsElsewhere('Handschrift und Häkchen', ['Handschrift', 'Häkchen'], german.resolvedOptions())).toBe('Handschrift, Häkchen')
  expect(listAsElsewhere('Rot und Grün, Blau', ['Rot und Grün', 'Blau'], german.resolvedOptions())).toBe('Rot und Grün, Blau')
  expect(listAsElsewhere('a, b und c', ['a', 'b', 'c'], german.resolvedOptions())).toBe('a, b und c')
  expect(listAsElsewhere('a und b', ['a', 'b'], new Intl.ListFormat('de').resolvedOptions())).toBe('a und b')
  expect(listAsElsewhere('', [], german.resolvedOptions())).toBe('')
  // run 53222606763: one name from right to left, which the page holds together itself
  expect(listAsElsewhere('\u2068\u2068متجر\u2069\u2069', ['\u2068متجر\u2069'], german.resolvedOptions())).toBe('\u2068متجر\u2069')
  expect(listAsElsewhere('\u2068متجر\u2069, ERP', ['متجر', 'ERP'], german.resolvedOptions())).toBe('متجر, ERP')
})

test('British minutes in short have their s, but for one', () => {
  const format = (locale: string, unit = 'minute', unitDisplay: 'short' | 'long' = 'short') => new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay, maximumFractionDigits: 1 })
  const british = format('en-GB')
  for (const [mac, elsewhere, count] of [['0 min', '0 mins', 0], ['1 min', '1 min', 1], ['3 min', '3 mins', 3], ['11 min', '11 mins', 11], ['1,200 min', '1,200 mins', 1200], ['1.5 min', '1.5 mins', 1.5]] as const) {
    expect(unitAsElsewhere(mac, british.resolvedOptions())).toBe(elsewhere)
    expect(unitAsElsewhere(elsewhere, british.resolvedOptions())).toBe(elsewhere)
    expect(british.format(count).replace(/[\u00a0\u202f]/g, ' ')).toBe(elsewhere)
  }
  for (const other of [format('en-US'), format('de'), format('en-GB', 'second'), format('en-GB', 'minute', 'long'), new Intl.NumberFormat('en-GB')]) expect(unitAsElsewhere('3 min', other.resolvedOptions())).toBe('3 min')
})
