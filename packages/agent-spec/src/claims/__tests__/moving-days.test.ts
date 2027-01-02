import { describe, expect, test } from 'bun:test'
import { isMoved, looksBack, type MovingWord, type ReadAt, readsOn, saySame } from '../../moved-days/index.ts'
import { type DayInField, movingWordsIn } from '../index.ts'

// 4 January 2027 is a Monday
const MONDAY = '2027-01-04'
const noon = (day: string): ReadAt => ({ day, moment: `${day}T11:00:00Z` })
const wordsIn = (text: string, from = MONDAY): MovingWord[] => movingWordsIn({ texts: [{ path: '/text', text }], writtenAt: () => noon(from) })
const one = (text: string, from = MONDAY): MovingWord => {
  const all = wordsIn(text, from)
  expect(all).toHaveLength(1)
  return all[0]!
}
/** What stands there, what it meant, its last right day, and what it is taken for on Thursday of the week after. */
const told = (text: string, from?: string) => wordsIn(text, from).map((word) => [word.written, word.meant, word.rightUntil, readsOn(word, '2027-01-14')])

describe('until when a word is right', () => {
  test.each([
    ['We come tomorrow between 9 and 11.', 'tomorrow', '2027-01-05', MONDAY, '2027-01-15'],
    ['Your parcel arrives today.', 'today', MONDAY, MONDAY, '2027-01-14'],
    ['Wir kommen morgen zwischen 9 und 11 Uhr.', 'morgen', '2027-01-05', MONDAY, '2027-01-15'],
    ['Nous venons après-demain.', 'après-demain', '2027-01-06', MONDAY, '2027-01-16'],
    ['We come in three days.', 'in three days', '2027-01-07', MONDAY, '2027-01-17'],
    ['I have looked at it yesterday.', 'yesterday', '2027-01-03', MONDAY, '2027-01-13'],
    // a day of the week is right until it is there
    ['We come on Friday.', 'Friday', '2027-01-08', '2027-01-08', null],
    ['Wir kommen am Freitag.', 'Freitag', '2027-01-08', '2027-01-08', null],
    ['We come on Monday.', 'Monday', '2027-01-11', '2027-01-11', null],
    // and on that Friday, the next one is another one
    ['We come next Friday.', 'next Friday', '2027-01-08', '2027-01-07', null],
    ['We come on Friday next week.', 'Friday next week', '2027-01-15', '2027-01-10', null],
    ['It broke last Friday.', 'last Friday', '2027-01-01', '2027-01-08', null],
    ['We deliver next week.', 'next week', '2027-01-11', '2027-01-10', '2027-01-18'],
    ['Wir liefern nächste Woche.', 'nächste Woche', '2027-01-11', '2027-01-10', '2027-01-18'],
    ['We deliver this week.', 'this week', MONDAY, '2027-01-10', '2027-01-11'],
    ['We call you at the weekend.', 'the weekend', MONDAY, '2027-01-10', '2027-01-11'],
    ['You have it by the end of the month.', 'the end of the month', '2027-01-01', '2027-01-31', '2027-01-01'],
    ['Die Rechnung kommt nächsten Monat.', 'nächsten Monat', '2027-02-01', '2027-01-31', '2027-02-01'],
    // a day with its date does not move, and is over at some time
    ['Your offer holds until 8 January 2027.', '8 January 2027', '2027-01-08', '2027-01-08', null],
    ['Bitte zahlen Sie bis zum 8. Januar.', '8. Januar', '2027-01-08', '2027-01-08', null],
    ['We come on Friday, 8 January.', '8 January', '2027-01-08', '2027-01-08', null],
    ['You find us there from 5 to 8 January.', '8 January', '2027-01-08', '2027-01-08', null],
  ] as const)('%s', (text, written, meant, rightUntil, later) => {
    expect(told(text)).toEqual([[written, meant, rightUntil, later]])
  })

  test('"next week" written on a Sunday is this one on Monday', () => {
    const word = one('We deliver next week.', '2027-01-10')
    expect(isMoved(word, noon('2027-01-10'))).toBe(false)
    expect(isMoved(word, noon('2027-01-11'))).toBe(true)
    expect([word.meant, readsOn(word, '2027-01-11')]).toEqual(['2027-01-11', '2027-01-18'])
  })

  test('a date without its year is the nearest one, also over New Year', () => {
    expect(told('We come on 5 January.', '2026-12-29').map(([, meant]) => meant)).toEqual(['2027-01-05'])
    expect(wordsIn('Your order of 29 December has come.', '2027-01-04')).toEqual([])
  })

  test.each([
    'Your order of 2 January is on its way.', 'Hamburg, 4 January 2027\n\nDear Kim,', 'The price holds from 5 January 2027.', 'Die Preise gelten ab dem 5. Januar 2027.', 'Ab Dienstag, dem 5. Januar, gilt das neue.', 'We open again after 5 January.',
    'We are open Monday to Friday.', 'Guten Morgen Kim', 'It takes 3 days.', 'We come on 03/04/2027.', 'Your parcel is on its way.',
  ])('is right on each day: %s', (text) => {
    expect(wordsIn(text)).toEqual([])
  })

  test.each([
    'You wrote: “Please come tomorrow.”', 'Sie schrieben: „Bitte kommen Sie morgen.“', 'You wrote "please come tomorrow", and we did.', 'Vous avez écrit « venez demain ».', 'We have it.\n\n> Please come tomorrow.\n> Kim',
  ])('what somebody else has written keeps its day: %s', (text) => {
    expect(wordsIn(text)).toEqual([])
  })

  test('what stands beside a quote is ours', () => {
    expect(told('You wrote “please come tomorrow”, and we come on Friday.').map(([word]) => word)).toEqual(['Friday'])
    expect(told('<p class="note">We come tomorrow.</p><a href="https://a.test/today">today</a> Or look at https://a.test/tomorrow').map(([word]) => word)).toEqual(['tomorrow', 'today'])
  })

  test('each part of a letter has the day on which it was written', () => {
    const texts = [{ path: '/text', text: 'We come tomorrow. Your parcel was sent today.' }]
    const words = movingWordsIn({ texts, writtenAt: (path, found) => noon(path === '/text' && found?.words === 'tomorrow' && found.text.slice(0, found.end) === 'We come tomorrow' ? '2026-12-30' : MONDAY) })
    expect(words.map(({ written, writtenOn, meant }) => [written, writtenOn, meant])).toEqual([['tomorrow', '2026-12-30', '2026-12-31'], ['today', MONDAY, MONDAY]])
  })

  test('a long text comes to its end, and each word is told once', () => {
    const began = performance.now()
    expect(wordsIn('The lamp is broken and the shade too. '.repeat(20_000))).toEqual([])
    expect(wordsIn('Please come tomorrow or on Friday. "No. '.repeat(400)).map(({ written }) => written)).toEqual(['tomorrow', 'Friday'])
    expect(wordsIn(Array.from({ length: 40 }, (_, day) => `It is there in ${day + 2} days.`).join(' ')).length).toBe(12)
    expect(performance.now() - began).toBeLessThan(3_000)
  })
})

describe('a day or a moment in a field', () => {
  const inField = (kind: DayInField['kind'], value: string, path = '/starts_at') => movingWordsIn({ texts: [], fields: [{ path, kind, value }], writtenAt: () => noon(MONDAY) })

  test('a day that was still to come is over the day after it', () => {
    const [word] = inField('day', '2027-01-05', '/delivery_on')
    expect(word).toEqual({ path: '/delivery_on', written: null, says: 'date', shift: null, writtenOn: MONDAY, meant: '2027-01-05', rightUntil: '2027-01-05' })
    expect(['2027-01-05', '2027-01-06'].map((day) => isMoved(word!, noon(day)))).toEqual([false, true])
    expect(inField('day', MONDAY)).toEqual([])
    expect(inField('day', '2027-01-02')).toEqual([])
    expect(inField('day', '2027-01-05', '/valid_from')).toEqual([])
  })

  test('a moment is over a quarter of an hour after it', () => {
    const [word] = inField('moment', '2027-01-04T13:00:00+01:00')
    expect([word!.says, word!.rightUntil]).toEqual(['moment', '2027-01-04T13:00:00+01:00'])
    const at = (moment: string): ReadAt => ({ day: moment.slice(0, 10), moment })
    expect(['2027-01-04T11:59:00Z', '2027-01-04T12:14:00Z', '2027-01-04T12:16:00Z', '2027-01-05T08:00:00Z'].map((moment) => isMoved(word!, at(moment)))).toEqual([false, false, true, true])
    expect(inField('moment', '2027-01-04T10:00:00Z')).toEqual([])
  })
})

describe('whoever has read it at one time', () => {
  test('has read it for another one when each word says the same then', () => {
    const [tomorrow, friday, until] = [one('We come tomorrow.'), one('We come on Friday.'), one('It holds until 8 January.')]
    expect(saySame([tomorrow], noon('2027-01-06'), noon('2027-01-06'))).toBe(true)
    expect(saySame([tomorrow], noon('2027-01-06'), noon('2027-01-07'))).toBe(false)
    expect(saySame([tomorrow], noon(MONDAY), noon('2027-01-05'))).toBe(false)
    expect(saySame([friday, until], noon(MONDAY), noon('2027-01-08'))).toBe(true)
    expect(saySame([friday], noon('2027-01-08'), noon('2027-01-09'))).toBe(false)
    expect(saySame([until], noon('2027-01-09'), noon('2027-01-12'))).toBe(true)
    expect(saySame([], noon(MONDAY), noon('2027-01-12'))).toBe(true)
  })

  test('only words that look back hold nothing up by themselves', () => {
    expect(['It broke yesterday.', 'It broke last Friday.', 'It came 3 days ago.'].map((text) => looksBack(one(text)))).toEqual([true, true, true])
    expect(['We come today.', 'We come on Friday.', 'We come next week.', 'It holds until 8 January.'].map((text) => looksBack(one(text)))).toEqual([false, false, false, false])
  })
})
