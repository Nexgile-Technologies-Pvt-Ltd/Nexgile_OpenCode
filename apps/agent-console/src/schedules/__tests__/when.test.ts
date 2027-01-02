/** When a schedule starts: the lines that the Runtime keeps, the fields of the form, and the words of the page. */
import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { dayName } from '../days.ts'
import { linesOf, USUAL_WHEN, type When, whenOf, whenWords } from '../when.ts'
import { cityOf } from '../../ui/time.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const when = (part: Partial<When>): When => ({ ...USUAL_WHEN, ...part })
const linesFrom = (part: Partial<When>) => linesOf(when(part))

/** Lines, what the form shows of them, and both languages. */
const SAID: ReadonlyArray<readonly [lines: string[], shows: Partial<When>, en: string, de: string]> = [
  [['0 7 * * 1-5'], { every: 'working_day', times: ['07:00'] }, 'Every working day at 07:00', 'Montag bis Freitag um 07:00'],
  [['30 2 * * *'], { every: 'day', times: ['02:30'] }, 'Every day at 02:30', 'Jeden Tag um 02:30'],
  [['0 5 * * 1'], { every: 'week', days: [1], times: ['05:00'] }, 'Every Monday at 05:00', 'Jeden Montag um 05:00'],
  [['15 6 * * 1,3,0'], { every: 'week', days: [1, 3, 7], times: ['06:15'] }, 'Every Monday, Wednesday and Sunday at 06:15', 'Jeden Montag, Mittwoch und Sonntag um 06:15'],
  [['0 6 1 * *'], { every: 'month', date: '1', times: ['06:00'] }, 'First day of the month at 06:00', 'Am Ersten des Monats um 06:00'],
  [['0 6 31 * *'], { every: 'month', date: '31' }, 'Every month on day 31 at 06:00', 'Jeden Monat am 31. um 06:00'],
  [['59 23 L * *'], { every: 'month_end', times: ['23:59'] }, 'Last day of the month at 23:59', 'Am letzten Tag des Monats um 23:59'],
  [['0 7,13 * * 1-5'], { times: ['07:00', '13:00'] }, 'Every working day at 07:00 and 13:00', 'Montag bis Freitag um 07:00 und 13:00'],
  [['0 7 * * *', '30 12 * * *'], { every: 'day', times: ['07:00', '12:30'] }, 'Every day at 07:00 and 12:30', 'Jeden Tag um 07:00 und 12:30'],
  [['0 * * * *'], { every: 'hour', minute: '0', from: 0, to: 23 }, 'Every hour', 'Jede Stunde'],
  [['1 * * * *'], { every: 'hour', minute: '1' }, 'Every hour, one minute past', 'Jede Stunde, eine Minute nach voll'],
  [['15 8-18 * * 1-5'], { every: 'hour', minute: '15', from: 8, to: 18, days: [1, 2, 3, 4, 5] }, 'Every hour from 08:15 to 18:15, on working days', 'Jede Stunde von 08:15 bis 18:15, Montag bis Freitag'],
  [['45 * * * 6,7'], { every: 'hour', minute: '45', days: [6, 7] }, 'Every hour, 45 minutes past, on Saturday and Sunday', 'Jede Stunde, 45 Minuten nach voll, am Samstag und Sonntag'],
]

describe('lines, fields and words', () => {
  for (const [lines, shows, english, german] of SAID) {
    test(lines.join(' and '), () => {
      const read = whenOf(lines)
      expect(read).toMatchObject(shows)
      // what the form shows is written again as the same time
      const again = linesOf(read)
      expect('lines' in again && whenOf(again.lines)).toEqual(read)
      expect([whenWords(en, lines), whenWords(de, lines)]).toEqual([english, german])
    })
  }

  test('days by their names, a Sunday as 0 or 7, and more spaces are the same', () => {
    for (const line of ['0 7 * * MON-FRI', '0 7 * * mon,tue,wed,thu,fri', ' 0  7 * * 1,2,3,4,5 ']) expect(whenOf([line])).toEqual(whenOf(['0 7 * * 1-5']))
    expect(whenOf(['0 7 * * 0'])).toEqual(whenOf(['0 7 * * SUN']))
    expect(whenOf(['0 7 * * 7']).days).toEqual([7])
    expect(linesFrom({ every: 'week', days: [1, 2, 3, 4, 5, 6, 7] })).toEqual({ lines: ['0 7 * * *'] })
    expect(linesFrom({ every: 'week', days: [6, 7] })).toEqual({ lines: ['0 7 * * 6,0'] })
    expect(linesFrom({ every: 'week', days: [2, 3, 4] })).toEqual({ lines: ['0 7 * * 2-4'] })
  })

  test('what the form cannot show stays a text, and nothing of it is lost', () => {
    const texts = [
      ['0 7 * 6 *'], ['0 7 1 * 1'], ['0 7 * * 1#2'], ['*/7 * * * *'], ['0 */3 * * *'], ['0 7 1,15 * *'], ['0 7 * * *', '0 7 1 * *'], ['0 7 * * 1', '0 9 * * 2'], ['* 7 * * *'],
      // no clock shows these. The Runtime says so, and the form must not make another time of them
      ['61 7 * * *'], ['0 25 * * *'], ['0 7 * * 8'], ['0 7 32 * *'], ['0 7 0 * *'], ['0 20-26 * * *'], ['0 18-8 * * *'], ['nonsense'], ['0 7 * *'], [''],
      // more times than fields help anybody
      ['0,10,20,30,40,50 * * * *'.replace('* * * *', '6-10 * * *')],
    ]
    for (const lines of texts) expect([lines, whenOf(lines)]).toEqual([lines, when({ every: 'lines', text: lines.join('\n') })])
    expect(linesFrom({ every: 'lines', text: ' 0 7 * 6 * \n\n0 9 * 7 *\n' })).toEqual({ lines: ['0 7 * 6 *', '0 9 * 7 *'] })
    expect(whenWords(en, ['0 7 * 6 *'])).toBeNull()
  })

  test('every so many minutes has words where the distance is always the same', () => {
    expect(['* * * * *', '*/1 * * * *', '*/15 * * * *', ' */30  * * * * '].map((line) => whenWords(en, [line]))).toEqual(['Every minute', 'Every minute', 'Every 15 minutes', 'Every 30 minutes'])
    expect(whenWords(de, ['*/5 * * * *'])).toBe('Alle 5 Minuten')
    expect([['*/7 * * * *'], ['*/0 * * * *'], ['*/15 8 * * *'], ['*/15 * * * *', '7 * * * *']].map((lines) => whenWords(en, lines))).toEqual([null, null, null, null])
  })
})

test('what is missing is said, and nothing is guessed', () => {
  const problems: ReadonlyArray<readonly [Partial<When>, string]> = [
    [{ times: [] }, 'times'], [{ times: ['07:00', ''] }, 'times'], [{ every: 'week', days: [] }, 'days'], [{ every: 'hour', days: [] }, 'days'],
    [{ every: 'hour', minute: '' }, 'minute'], [{ every: 'hour', minute: '60' }, 'minute'], [{ every: 'hour', minute: '-1' }, 'minute'], [{ every: 'hour', minute: '1.5' }, 'minute'],
    [{ every: 'hour', from: 18, to: 8 }, 'hours'], [{ every: 'lines', text: ' \n ' }, 'text'],
  ]
  for (const [part, problem] of problems) expect([part, linesFrom(part)]).toEqual([part, { problem }] as never)
})

test('the same time twice is one, and times with the same minute share a line', () => {
  expect(linesFrom({ times: ['13:00', '07:00', '13:00', '09:30'] })).toEqual({ lines: ['0 7,13 * * 1-5', '30 9 * * 1-5'] })
})

test('names of days and zones', () => {
  expect([1, 7].map((day) => dayName('en', day))).toEqual(['Monday', 'Sunday'])
  expect([1, 2, 3, 4, 5, 6, 7].map((day) => dayName('en', day, 'short')).join(' ')).toBe('Mo Tu We Th Fr Sa Su')
  expect([1, 2, 3, 4, 5, 6, 7].map((day) => dayName('de', day, 'short')).join(' ')).toBe('Mo Di Mi Do Fr Sa So')
  expect(['Europe/Berlin', 'America/New_York', 'America/Argentina/Buenos_Aires', 'UTC'].map(cityOf)).toEqual(['Berlin', 'New York', 'Buenos Aires', 'UTC'])
})
