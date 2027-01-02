import { describe, expect, test } from 'bun:test'
import { canBeCounted, countedDaysIn, countedFromAnotherDay, type DatedText, dayOfLetter, type TakenValue } from '../index.ts'

// 1 January 2027 is a Friday
const FRIDAY = '2027-01-01'
const MONDAY = '2027-01-04'
const means = (text: string, from = FRIDAY): Array<[string, ...string[]]> => countedDaysIn(text).map((one) => [one.text, ...one.days(from)])

describe('a word that is another day on each day', () => {
  test.each([
    ['Please send somebody tomorrow.', 'tomorrow', '2027-01-02'],
    ['Can you come the day after tomorrow?', 'the day after tomorrow', '2027-01-03'],
    ['It was here yesterday.', 'yesterday', '2026-12-31'],
    ['It was here the day before yesterday.', 'the day before yesterday', '2026-12-30'],
    ['Please call me in three days.', 'in three days', '2027-01-04'],
    ['Please call me in 2 weeks.', 'in 2 weeks', '2027-01-15'],
    ['I ordered it 10 days ago.', '10 days ago', '2026-12-22'],
    ['I ordered it a week ago.', 'a week ago', '2026-12-25'],
    ['Call me in a week.', 'in a week', '2027-01-08'],
    ['Bitte schicken Sie morgen jemanden vorbei.', 'morgen', '2027-01-02'],
    ['Morgen bin ich nicht da.', 'Morgen', '2027-01-02'],
    ['Übermorgen passt es.', 'Übermorgen', '2027-01-03'],
    ['Das kam vorgestern an.', 'vorgestern', '2026-12-30'],
    ['Bitte in 14 Tagen noch einmal.', 'in 14 Tagen', '2027-01-15'],
    ['Bitte in drei Tagen noch einmal.', 'in drei Tagen', '2027-01-04'],
    ['Das war vor zwei Tagen.', 'vor zwei Tagen', '2026-12-30'],
    ['Bitte in einer Woche.', 'in einer Woche', '2027-01-08'],
    ['Venez demain, s’il vous plaît.', 'demain', '2027-01-02'],
    ['Elle est arrivée hier, et la lampe est cassée.', 'hier', '2026-12-31'],
    ['Il est venu il y a 3 jours.', 'il y a 3 jours', '2026-12-29'],
    ['Venga mañana por la mañana.', 'mañana', '2027-01-02'],
    ['Llegó hace 3 días.', 'hace 3 días', '2026-12-29'],
    ['Venite domani, per favore.', 'domani', '2027-01-02'],
    ['È arrivato 3 giorni fa.', '3 giorni fa', '2026-12-29'],
    ['Kunt u overmorgen komen?', 'overmorgen', '2027-01-03'],
    ['Kunt u over 3 dagen komen?', 'over 3 dagen', '2027-01-04'],
    ['Venha amanhã.', 'amanhã', '2027-01-02'],
    ['Proszę przyjść jutro.', 'jutro', '2027-01-02'],
    ['We need it at the end of the month.', 'the end of the month', '2027-01-31'],
    ['Wir brauchen es zum Monatsende.', 'Monatsende', '2027-01-31'],
  ])('%s', (text, word, day) => {
    expect(means(text)).toEqual([[word, day]])
  })

  test('a day of the week is the coming one first, and "next Friday" can be two', () => {
    expect(means('Please come on Tuesday.')).toEqual([['Tuesday', '2027-01-05', '2026-12-29']])
    // the mail itself was written on a Friday
    expect(means('Please come on Friday.')).toEqual([['Friday', '2027-01-08', '2027-01-01', '2026-12-25']])
    expect(means('Please come next Friday.')).toEqual([['next Friday', '2027-01-08', '2027-01-15']])
    expect(means('Bitte nächsten Dienstag.')).toEqual([['nächsten Dienstag', '2027-01-05', '2027-01-12']])
    expect(means('Venez mardi prochain.')).toEqual([['mardi prochain', '2027-01-05', '2027-01-12']])
    expect(means('I got it last Tuesday.')).toEqual([['last Tuesday', '2026-12-29', '2026-12-22']])
    expect(means('I got it last Friday.')).toEqual([['last Friday', '2026-12-25', '2026-12-18']])
    expect(means('Am Dienstagnachmittag passt es.')).toEqual([['Dienstagnachmittag', '2027-01-05', '2026-12-29']])
    expect(means('Bitte nächste Woche Dienstag.')).toEqual([['nächste Woche Dienstag', '2027-01-05']])
    expect(means('Please come on Tuesday next week.')).toEqual([['Tuesday next week', '2027-01-05']])
    // written on Monday, the Tuesday of next week is not the coming one
    expect(means('Please come on Tuesday next week.', MONDAY)).toEqual([['Tuesday next week', '2027-01-12']])
  })

  test.each([
    'Guten Morgen, die Lampe ist kaputt.', 'Morgen, Kim!', 'Ich bin am Morgen da.', 'Es kam am Morgen.',
    'Kommen Sie jeden Morgen.', 'Wir sind hier, und das Paket ist auch hier.', 'Por la mañana no estoy.', 'We are open Monday to Friday.', 'Montag bis Freitag sind wir da.', 'Every Friday we are closed.', 'Jeden Freitag.',
    'Freitags sind wir nicht da.', 'On Friday, 8 January 2027, please.', 'am Freitag, dem 8. Januar', 'It takes 3 days.', 'in 3 working days', 'in 5 Werktagen', 'within 14 days', 'The lamp is broken.', '',
  ])('says no such day: %s', (text) => {
    expect(means(text)).toEqual([])
  })

  test('each word of a text is there once, in its order', () => {
    expect(means('I called yesterday. Please come tomorrow or on Tuesday, not the day after tomorrow.').map(([word]) => word)).toEqual(['yesterday', 'tomorrow', 'Tuesday', 'the day after tomorrow'])
  })

  test('the end of February, and the turn of a year', () => {
    expect(means('End of the month is fine.', '2028-02-10')).toEqual([['End of the month', '2028-02-29']])
    expect(means('Please come tomorrow.', '2026-12-31')).toEqual([['tomorrow', FRIDAY]])
  })
})

const day = (value: string): TakenValue => ({ path: '/on', kind: 'day', value })
const letter = (text: string, writtenOn: string | null = FRIDAY, more: Partial<DatedText> = {}): DatedText => ({ text, writtenOn, ...more })
const asked = (value: string, texts: DatedText[], readOn: string[] = [MONDAY]) => countedFromAnotherDay([day(value)], texts, readOn).map(({ written, took, other, writtenOn }) => [written, took, other, writtenOn])

describe('a day that was counted from the day on which somebody read it', () => {
  const COME = 'Please send somebody tomorrow.'

  test('a letter of Friday is read on Monday: Tuesday is asked about, and Saturday is not', () => {
    expect(countedFromAnotherDay([day('2027-01-05')], [letter(COME)], [MONDAY])).toEqual([
      { path: '/on', kind: 'day', written: 'tomorrow', took: '2027-01-05', other: '2027-01-02', tells: 'text', writtenOn: FRIDAY },
    ])
    expect(asked('2027-01-02', [letter(COME)])).toEqual([])
    expect(asked('2027-01-20', [letter(COME)])).toEqual([])
  })

  test('nobody is asked when it is read on the same day, or when nobody knows when it was written', () => {
    expect(asked('2027-01-05', [letter(COME, MONDAY)])).toEqual([])
    expect(asked('2027-01-05', [letter(COME, null)])).toEqual([])
    // another text of an unknown day can have meant this one
    expect(asked('2027-01-05', [letter(COME), letter(COME, null)])).toEqual([])
  })

  test('a text that is from a later day than it is read has no day that anybody knows', () => {
    expect(asked('2027-01-05', [letter(COME, '2027-01-09')])).toEqual([])
    expect(asked('2027-01-05', [letter(COME, '2027-01-03')], ['2027-01-02', MONDAY])).toHaveLength(1)
  })

  test('the run began on one day and goes on at another: both are days from which somebody can have counted', () => {
    expect(asked('2027-01-03', [letter(COME)], [MONDAY, '2027-01-02'])).toEqual([['tomorrow', '2027-01-03', '2027-01-02', FRIDAY]])
  })

  test.each([
    ['with its date', `${COME} That is 5 January.`, []],
    ['with its name', `${COME} Or on Tuesday.`, []],
    ['as a part of next week', `${COME} Or next week.`, []],
    ['with its name, as a day on which nobody is there', `${COME} On Tuesday I am away.`, [['tomorrow', '2027-01-05', '2027-01-02', FRIDAY]]],
    ['with its name, as a day on which nobody is there, in German', 'Bitte schicken Sie morgen jemanden. Am Dienstag bin ich nicht da.', [['morgen', '2027-01-05', '2027-01-02', FRIDAY]]],
    ['with its date, as a day on which nobody is there', `${COME} I am away on 5 January 2027.`, [['tomorrow', '2027-01-05', '2027-01-02', FRIDAY]]],
  ])('the text says the day that was taken: %s', (_, text, expected) => {
    expect(asked('2027-01-05', [letter(text)])).toEqual(expected as string[][])
  })

  test('that a system offers this day does not say why it was taken, and a day that stands there by itself does', () => {
    const free = '2027-01-05\n2027-01-06\n2027-01-07'
    expect(asked('2027-01-05', [letter(COME), letter(free, null, { isList: true })])).toHaveLength(1)
    expect(asked('2027-01-05', [letter(COME), letter('2027-01-05', null)])).toEqual([])
  })

  test('a day of the week and a number of days are counted in the same way', () => {
    // written on Friday: Monday is 4 January. Read on Tuesday, the coming one is 11 January
    expect(asked('2027-01-11', [letter('Please come on Monday.')], ['2027-01-05'])).toEqual([['Monday', '2027-01-11', '2027-01-04', FRIDAY]])
    expect(asked('2027-01-07', [letter('Bitte in drei Tagen anrufen.')])).toEqual([['in drei Tagen', '2027-01-07', '2027-01-04', FRIDAY]])
    expect(asked('2027-01-03', [letter('I paid yesterday.')])).toEqual([['yesterday', '2027-01-03', '2026-12-31', FRIDAY]])
    expect(asked('2027-02-28', [letter('We need it at the end of the month.', '2027-01-31')], ['2027-02-01'])).toEqual([['the end of the month', '2027-02-28', '2027-01-31', '2027-01-31']])
  })

  test('"today" in a letter says nothing about the day of a booking', () => {
    expect(asked(MONDAY, [letter('It came today, and it is broken.')])).toEqual([])
  })

  test('shortly after midnight "tomorrow" can be the day that has just begun', () => {
    expect(asked('2027-01-05', [letter(COME, FRIDAY, { isNight: true })])).toHaveLength(1)
    expect(asked('2027-01-02', [letter(COME, '2027-01-02', { isNight: true })])).toEqual([])
  })

  test('only days are looked at, and a day far away was taken from somewhere else', () => {
    expect(canBeCounted({ path: '/n', kind: 'number', value: '5' }, [MONDAY])).toBe(false)
    expect(canBeCounted(day(MONDAY), [MONDAY])).toBe(false)
    expect(canBeCounted(day('2031-01-01'), [MONDAY])).toBe(false)
    expect(canBeCounted(day('not a day'), [MONDAY])).toBe(false)
    expect(canBeCounted(day('2027-01-05'), [MONDAY])).toBe(true)
  })

  test('a long text without such a word costs nothing, and one with thousands of them comes to its end', () => {
    const began = performance.now()
    expect(countedDaysIn('The lamp is broken and the shade too. '.repeat(20_000))).toEqual([])
    expect(countedDaysIn('Please come tomorrow or on Friday. '.repeat(400))).toHaveLength(800)
    expect(performance.now() - began).toBeLessThan(3_000)
  })
})

describe('the day of a letter', () => {
  test.each([
    ['Kim Example\nMain Street 1\n\nHamburg, 1 January 2027\n\nYour order of 5 December 2026\n\nDear Sirs,\nplease come tomorrow.', FRIDAY],
    ['Your order of 5 December 2026\n\nHamburg, den 1. Januar 2027\n\nGuten Tag', FRIDAY], ['New York, January 1, 2027', FRIDAY], ['Madrid, 1 de enero de 2027', FRIDAY], ['01.01.2027\n\nGuten Tag', FRIDAY], ['2027-01-01', FRIDAY],
    ['From: kim@example.test\nDate: Fri, 1 Jan 2027 16:40:00 +0100\nSubject: Lamp\n\nPlease come tomorrow.', FRIDAY], ['Von: Kim\nGesendet: Freitag, 1. Januar 2027 16:40\nAn: Service', FRIDAY], ['**Date:** 2027-01-01T16:40:00Z', FRIDAY],
    // it can be 1 February or 2 January
    ['01/02/2027\n\nDear Sirs', null], ['Hamburg, 13/02/2027', '2027-02-13'],
    ['Invoice of 1 January 2027', null], ['On Friday, 1 January 2027 we got a lamp, and it is broken.', null], ['1 January 2027 to 5 January 2027', null], ['Please come tomorrow.', null], ['', null],
  ])('%j', (text, day) => {
    expect(dayOfLetter(text)).toBe(day)
  })
})
