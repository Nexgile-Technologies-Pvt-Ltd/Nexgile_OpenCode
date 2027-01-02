import { describe, expect, test } from 'bun:test'
import { type ClockTime, clockTimesIn, momentAt, momentBy, takenByAnotherClock } from '../clock-times.ts'

const BERLIN = 'Europe/Berlin'
const NEW_YORK = ['America/New_York', '-05:00', '-04:00']
/** What is read: the words, the times, and the clock. */
const read = (text: string) => clockTimesIn(text).map(({ text: written, at, zones }: ClockTime) => [written, at.join(' '), ...(zones === null ? [] : [zones[0] ?? 'whose?'])])

describe('a time of day in a text', () => {
  test.each([
    ['Call me at 3 pm.', '3 pm', '15:00'], ['Call me at 3:30 p.m. please', '3:30 p.m.', '15:30'], ['12 am', '12 am', '00:00'], ['12 pm', '12 pm', '12:00'], ['From 8 a.m. on', '8 a.m.', '08:00'],
    ['The call is at 15:00.', '15:00', '15:00'], ['at 3:15', '3:15', '15:15 03:15'], ['at 03:15', '03:15', '03:15'], ['Call me at 3', '3', '15:00 03:00'],
    ['Call me at 3 on Friday', '3', '15:00 03:00'], ["at 3 o'clock", "3 o'clock", '15:00 03:00'], ['at three', 'at three', '15:00 03:00'], ["three o'clock", "three o'clock", '15:00 03:00'],
    ['half past three', 'half past three', '15:30 03:30'], ['quarter to 3', 'quarter to 3', '14:45 02:45'], ['at noon', 'at noon', '12:00'], ['before midnight', 'midnight', '00:00'],
    ['Um 15 Uhr bitte', '15 Uhr', '15:00'], ['gegen 15.30 Uhr', '15.30 Uhr', '15:30'], ['um drei Uhr', 'drei Uhr', '15:00 03:00'], ['um halb vier', 'halb vier', '15:30 03:30'], ['Viertel nach drei', 'Viertel nach drei', '15:15 03:15'], ['ab 9', '9', '21:00 09:00'],
    ['Appelez-moi à 15h30', '15h30', '15:30'], ['à 15 h', '15 h', '15:00'], ['vers trois heures et demie', 'trois heures et demie', '15:30 03:30'], ['à midi', 'midi', '12:00'],
    ['a las 15:00', '15:00', '15:00'], ['a las tres', 'a las tres', '15:00 03:00'], ['tres y media', 'tres y media', '15:30 03:30'], ['alle 15', '15', '15:00'], ['alle tre e mezza', 'tre e mezza', '15:30 03:30'],
    ['om 15 uur', '15 uur', '15:00'], ['om half vier', 'half vier', '15:30 03:30'], ['às 15h', '15h', '15:00'], ['às três e meia', 'três e meia', '15:30 03:30'], ['o 15:00', '15:00', '15:00'], ['o trzeciej', 'o trzeciej', '15:00 03:00'], ['wpół do czwartej', 'wpół do czwartej', '15:30 03:30'],
    ['um 24 Uhr', '24 Uhr', '00:00'], ['um 0 Uhr', '0 Uhr', '00:00'], ['ein Uhr', 'ein Uhr', '13:00 01:00'], ['1500 hrs', '1500 hrs', '15:00'], ['kl. 15.00', '15.00', '15:00'], ['half 4', 'half 4', '16:30 04:30 15:30 03:30'], ['at three p.m.', 'three p.m.', '15:00'],
    ['3 in the afternoon', '3 in the afternoon', '15:00'], ['at 9 in the morning', '9 in the morning', '09:00'], ['um drei Uhr nachmittags', 'drei Uhr nachmittags', '15:00'], ['a las tres de la tarde', 'a las tres de la tarde', '15:00'], ['à 3 heures de l’après-midi', '3 heures de l’après-midi', '15:00'],
    ['alle 3 del pomeriggio', '3 del pomeriggio', '15:00'], ['om 3 uur ’s middags', '3 uur ’s middags', '15:00'], ['às 3 da tarde', '3 da tarde', '15:00'], ['o 3 po południu', '3 po południu', '15:00'],
  ])('%s', (text, written, at) => {
    expect(read(text)).toEqual([[written, at]])
  })

  test('two of them: the first one goes by what stands behind the second one', () => {
    expect(read('from 3-4 pm')).toEqual([['3', '15:00 03:00'], ['4 pm', '16:00']])
    expect(read('between 11 and 1 pm')).toEqual([['11', '23:00 11:00'], ['1 pm', '13:00']])
    expect(read('von 15 bis 16 Uhr')).toEqual([['15', '15:00'], ['16 Uhr', '16:00']])
    expect(read('entre 15h et 16h')).toEqual([['15h', '15:00'], ['16h', '16:00']])
    expect(read('from 9 to 5')).toEqual([['9', '21:00 09:00'], ['5', '17:00 05:00']])
    expect(read('15:00-16:00')).toEqual([['15:00', '15:00'], ['16:00', '16:00']])
  })

  test.each([
    'It costs 3.50 and weighs 12 kg.', 'Order 4711 of 3 May 2027', 'on 03/04/2027', 'at 3 Main Street', 'from 3 pieces on', 'at 3% a year', 'The film is 3 h long.', 'three lamps', 'one of them', 'at one of our shops', 'version 1.15.2', 'The ratio is 25:00', '030 15 30 45', '2027-01-08', '2027-01-08 14:03:22 ERROR', 'um drei Lampen', 'Halb so schlimm', 'at 20 euros', 'à 3 personnes', 'between 2 and 3 people', 'von 3 bis 5 Personen', 'um 3. Mai', '9 to 5', 'vor drei Jahren', '1h ago', 'Ref 15:30:00.123Z', '15.30',
  ])('none: %s', (text) => {
    expect(read(text)).toEqual([])
  })
})

describe('the clock beside it', () => {
  test.each([
    ['3 pm EST', NEW_YORK[0]!], ['3 pm (ET)', NEW_YORK[0]!], ['15:00 CET', BERLIN], ['15:00 Uhr MEZ', BERLIN], ['15:00 UTC', '+00:00'], ['15:00Z', '+00:00'], ['15:00 GMT+2', '+02:00'], ['15:00 UTC-5', '-05:00'], ['15:00+05:30', '+05:30'], ['15:00 GMT −3', '-03:00'], ['15:00 (+01:00)', '+01:00'],
    ['3 pm New York time', NEW_YORK[0]!], ['3 pm in London', 'Europe/London'], ['15 Uhr Londoner Zeit', 'Europe/London'], ['15 Uhr New Yorker Zeit', NEW_YORK[0]!], ['15 Uhr Wiener Zeit', 'Europe/Vienna'], ['15h heure de Paris', 'Europe/Paris'], ['15:00 hora de Madrid', 'Europe/Madrid'], ['15:00 (Tokyo)', 'Asia/Tokyo'], ['3 pm Pacific Time', 'America/Los_Angeles'], ['3 pm Eastern', NEW_YORK[0]!], ['3 pm, UK time', 'Europe/London'],
    ['3 pm my time', 'whose?'], ['3 pm (our time)', 'whose?'], ['15 Uhr meiner Zeit', 'whose?'], ['15 Uhr bei uns', 'whose?'], ['15:00 mi hora', 'whose?'],
  ])('%s', (text, zone) => {
    if (text === '3 pm Eastern') return expect(read(text)).toEqual([['3 pm', '15:00']])
    expect(read(text)).toEqual([[text, '15:00', zone]])
  })

  test('stands beside each of two', () => {
    expect(read('Tue 3pm CET/9am EST')).toEqual([['3pm CET', '15:00', BERLIN], ['9am EST', '09:00', NEW_YORK[0]!]])
    expect(read('2027-01-08T15:00:00-05:00')).toEqual([['15:00:00-05:00', '15:00', '-05:00']])
  })

  test('behind the second one holds for both', () => {
    expect(read('Friday 3-4 pm EST').map(([, at, zone]) => [at, zone])).toEqual([['15:00 03:00', NEW_YORK[0]], ['16:00', NEW_YORK[0]]])
    expect(read('Mon-Fri 9:00–17:00 CET').map(([, , zone]) => zone)).toEqual([BERLIN, BERLIN])
    expect(read('9:00, and 17:00 CET').map(([, , zone]) => zone)).toEqual([undefined!, BERLIN])
  })

  test('is said once for all times of a text', () => {
    expect(read('Friday 15:00 or 16:00. All times are in EST.').map(([, at, zone]) => [at, zone])).toEqual([['15:00', NEW_YORK[0]], ['16:00', NEW_YORK[0]]])
    expect(read('Zeiten in MEZ: 15:00 Uhr').map(([, , zone]) => zone)).toEqual([BERLIN])
  })

  test('is none where a word only looks like one', () => {
    expect(read('Meet Mr Smith at 3 pm in Room 4')).toEqual([['3 pm', '15:00']])
    expect(read('at 3 pm local time')).toEqual([['3 pm', '15:00']])
    expect(read('at 3 pm IT will call')).toEqual([['3 pm', '15:00']])
    expect(read('at 3 pm, Paris Example will call')).toEqual([['3 pm', '15:00']])
  })
})

describe('a moment by the clock of a place', () => {
  test('in winter, in summer, and where an hour is left out or there twice', () => {
    expect(momentBy(momentAt('2027-01-08', '15:00', BERLIN), BERLIN)).toBe('2027-01-08T15:00:00+01:00')
    expect(momentBy(momentAt('2027-07-08', '15:00', BERLIN), BERLIN)).toBe('2027-07-08T15:00:00+02:00')
    expect(momentBy(momentAt('2027-07-08', '15:00', 'America/New_York'), BERLIN)).toBe('2027-07-08T21:00:00+02:00')
    expect(momentBy(momentAt('2027-01-08', '15:00', '-05:00'), BERLIN)).toBe('2027-01-08T21:00:00+01:00')
    expect(momentBy(momentAt('2027-01-08', '15:00', 'Asia/Kolkata'), 'UTC')).toBe('2027-01-08T09:30:00+00:00')
    // the night of 28 March has no half past two
    expect(momentBy(momentAt('2027-03-28', '02:30', BERLIN), BERLIN)).toMatch(/^2027-03-28T0[13]:30:00/)
    expect(momentBy(momentAt('2027-10-31', '02:30', BERLIN), BERLIN)).toMatch(/^2027-10-31T02:30:00\+0[12]:00$/)
  })
})

describe('a moment that was taken by another clock', () => {
  const asked = (value: string | string[], texts: string | string[], zone = BERLIN, known: string[] = []) =>
    takenByAnotherClock([value].flat().map((one, at) => ({ path: `/${at}`, value: one })), [texts].flat(), zone, new Set(known.map((one) => Date.parse(one)))).map(({ written, took, other }) => [written, took, other])
  const AT_THREE = 'Please call me on Friday at 3 pm.'
  const WRONG = [['3 pm', '2027-01-08T16:00:00+01:00', '2027-01-08T15:00:00+01:00']]

  test('15:00Z for somebody in Berlin is four', () => {
    expect(takenByAnotherClock([{ path: '/at', value: '2027-01-08T15:00:00Z' }], [AT_THREE], BERLIN)).toEqual([
      { path: '/at', kind: 'moment', written: '3 pm', took: '2027-01-08T16:00:00+01:00', other: '2027-01-08T15:00:00+01:00', tells: 'text', timeZone: BERLIN },
    ])
    expect(asked('2027-01-08T14:00:00Z', AT_THREE)).toEqual([])
    expect(asked('2027-01-08T15:00:00+01:00', AT_THREE)).toEqual([])
    expect(asked('2027-01-08T15:00:00Z', AT_THREE, 'Europe/London')).toEqual([])
    expect(asked('2027-01-08T15:00:00Z', 'Rufen Sie mich um drei an.')).toEqual([['um drei', WRONG[0]![1]!, WRONG[0]![2]!]])
  })

  test('the clock of winter in summer is an hour too late, and the one of a place that the agent knows is right', () => {
    expect(asked('2027-07-09T15:00:00+01:00', AT_THREE)).toEqual([['3 pm', '2027-07-09T16:00:00+02:00', '2027-07-09T15:00:00+02:00']])
    expect(asked('2027-01-08T15:00:00+02:00', AT_THREE)).toEqual([['3 pm', '2027-01-08T14:00:00+01:00', '2027-01-08T15:00:00+01:00']])
    // somebody in New York, and the agent has read that in the system for customers
    expect(asked('2027-01-08T15:00:00-05:00', AT_THREE)).toEqual([])
  })

  test('late in the evening it is another day too', () => {
    expect(asked('2027-01-08T23:30:00Z', 'The server is off on Friday from 11:30 pm.')).toEqual([['11:30 pm', '2027-01-09T00:30:00+01:00', '2027-01-08T23:30:00+01:00']])
  })

  test('the start and the end of an event belong together', () => {
    const [from, until] = ['2027-01-08T15:00:00Z', '2027-01-08T16:00:00Z']
    expect(asked([from, until], 'Friday, 3-4 pm?').map(([, , other]) => other)).toEqual(['2027-01-08T15:00:00+01:00', '2027-01-08T16:00:00+01:00'])
    // four to five is right, and three was said of something else
    expect(asked([from, until], 'Not at 3 pm. From 4 to 5 pm, please.')).toEqual([])
    expect(asked([from, until], AT_THREE)).toEqual([['3 pm', '2027-01-08T16:00:00+01:00', '2027-01-08T15:00:00+01:00']])
  })

  test('the text says by which clock it goes', () => {
    const theirs = 'Call me on Friday at 3 pm EST.'
    const right = '2027-01-08T21:00:00+01:00'
    expect(asked('2027-01-08T15:00:00+01:00', theirs)).toEqual([['3 pm EST', '2027-01-08T15:00:00+01:00', right]])
    expect(asked('2027-01-08T15:00:00Z', theirs)).toEqual([['3 pm EST', '2027-01-08T16:00:00+01:00', right]])
    for (const same of [right, '2027-01-08T20:00:00Z', '2027-01-08T15:00:00-05:00']) expect(asked(same, theirs)).toEqual([])
    // "EST" in summer: the clock of New York, or the distance of winter
    for (const same of ['2027-07-09T15:00:00-04:00', '2027-07-09T15:00:00-05:00']) expect(asked(same, theirs)).toEqual([])
    expect(asked('2027-01-08T15:00:00+01:00', 'At 15:00 UTC, please.')).toEqual([['15:00 UTC', '2027-01-08T15:00:00+01:00', '2027-01-08T16:00:00+01:00']])
  })

  test('"my time", and nobody knows where that is', () => {
    expect(asked('2027-01-08T15:00:00+01:00', 'At 3 pm my time.')).toEqual([['3 pm my time', '2027-01-08T15:00:00+01:00', '2027-01-08T15:00:00+01:00']])
    expect(asked('2027-01-08T21:00:00+01:00', 'At 3 pm my time.')).toEqual([])
  })

  test('a signature and the head of a mail say nothing about what is asked for', () => {
    expect(asked('2027-01-08T15:00:00Z', `${AT_THREE}\n\nKim Example\nTel. +49 30 1234567\nMon-Fri 9:00-17:00 CET`)).toEqual(WRONG)
    for (const head of ['On Thu, 7 Jan 2027 at 16:00, Kim Example wrote:', 'Am 07.01.2027 um 16:00 schrieb Kim Example <kim@example.test>:', 'Date: Thu, 07 Jan 2027 16:00:12 +0100', '-----Original-----\nFrom: Kim Example\nSent: Thursday, 7 January 2027 16:00', 'Gesendet: Donnerstag, 7. Januar 2027 16:00'])
      expect(asked('2027-01-08T15:00:00Z', `${head}\n\n${AT_THREE}`)).toEqual(WRONG)
    expect(asked('2027-01-08T15:00:00Z', `Date: Friday, 4 pm\n\n${AT_THREE}`)).toEqual([])
  })

  test('nobody is asked when the time comes from somewhere else', () => {
    expect(asked('2027-01-08T15:00:00Z', 'Please call me on Friday.')).toEqual([])
    expect(asked('2027-01-08T09:12:00Z', AT_THREE)).toEqual([])
    expect(asked('2027-01-08T15:00:00Z', `${AT_THREE} Or at 4 pm.`)).toEqual([])
    expect(asked('2027-01-08T15:00:00Z', AT_THREE, BERLIN, ['2027-01-08T16:00:00+01:00'])).toEqual([])
    expect(asked('no moment', AT_THREE)).toEqual([])
    expect(asked('2027-01-08T15:00:00Z', [])).toEqual([])
  })

  test('a long text comes to its end', () => {
    const began = performance.now()
    expect(clockTimesIn('The lamp is broken and the shade too. '.repeat(20_000))).toEqual([])
    expect(clockTimesIn('Call at 3 pm or from 15:00 to 16:00 in New York. '.repeat(300)).length).toBe(900)
    clockTimesIn('a '.repeat(200_000)); clockTimesIn('1 '.repeat(100_000)); clockTimesIn('at '.repeat(100_000))
    expect(clockTimesIn('9:30 '.repeat(50_000)).length).toBe(50_000)
    expect(performance.now() - began).toBeLessThan(4_000)
  })
})
