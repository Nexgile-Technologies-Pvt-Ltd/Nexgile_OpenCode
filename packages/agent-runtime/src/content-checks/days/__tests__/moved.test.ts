/** GRD-7: a day is written as before, and is another one. */
import { describe, expect, test } from 'bun:test'
import { Maker, randomFrom } from '../../__tests__/test-set.ts'
import { chosenTexts } from '../../__tests__/chosen-texts.ts'
import { dayToHide, daysOfMeaning, isoDay, newMove, shownOfKept, trueDay, withYearThatCounts } from '../kept.ts'
import { daysIn, howRead, meaningOf, movedForModel, movedWords, yearsOf } from '../moved.ts'

const EU = { monthFirst: false, year: 2026 }
const moved = (words: string, by: number, how = EU): string | null => {
  const read = daysIn(words, how)
  return read && movedWords(read, by, how.year)
}

describe('the same words, another day', () => {
  test.each([
    ['3 May', -12, '21 April'],
    ['10 May', -12, '28 April'],
    ['3 May 2026', -7, '26 April 2026'],
    ['3. Mai 2026', -7, '26. April 2026'],
    ['3rd of May', -1, '2nd of May'],
    ['May 3, 2026', -7, 'April 26, 2026'],
    ['Mar 12', 7, 'Mar 19'],
    ['03.05.2026', -7, '26.04.2026'],
    ['3.5.26', -7, '26.4.26'],
    ['2026-05-03', -140, '2025-12-14'],
    ['20260503', -7, '20260426'],
    ['May 2026', -35, 'April 2026'],
    ['3–10 May 2026', -7, '26 April–3 May 2026'],
    ['3. bis 10. Mai', -7, '26. April bis 3. Mai'],
    ['28 December 2025 to 3 January 2026', -7, '21 December 2025 to 27 December 2025'],
    ['2026年5月3日', -7, '2026年4月26日'],
    ['3 mai 2026', -7, '26 avril 2026'],
  ])('%s by %d days: %s', (words, by, wanted) => {
    expect(moved(words, by)).toBe(wanted)
  })

  test('a month in numbers comes first where the other days of the text say so', () => {
    expect(howRead(['04/05/2026', '12/25/2026'], false).monthFirst).toBe(true)
    expect(howRead(['04/05/2026', '25/12/2026'], true).monthFirst).toBe(false)
    expect(howRead(['04/05/2026'], false)).toEqual({ monthFirst: false, year: 2026 })
    expect(moved('04/05/2026', 1, { monthFirst: true, year: 2026 })).toBe('04/06/2026')
    expect(moved('04/05/2026', 1)).toBe('05/05/2026')
  })

  test.each(['31.02.2026', '45 May', 'in three weeks', 'May', ''])('nobody reads a day in %s', (words) => {
    const read = daysIn(words, EU)
    if (words !== 'May') expect(read).toBeNull()
    else expect(meaningOf(read!, 2026)).toBe('2026-05')
  })
})

describe('what a model reads', () => {
  const shown = (words: string, by: number, year: number | null = 2026) => movedForModel(daysIn(words, { monthFirst: false, year })!, by, year)
  test('nobody has to guess which number is the month', () => {
    expect(shown('03/05/2026', -21)).toBe('2026-04-12')
    expect(shown('3/5', -21)).toBe('12 April')
  })
  test('a day without a year has one when it lies in another year now', () => {
    expect(shown('3 May', -21)).toBe('12 April')
    expect(shown('3 May', -210)).toBe('5 October 2025')
    expect(shown('3. Mai', -210)).toBe('5. Oktober 2025')
    expect(shown('May 3', -210)).toBe('October 5, 2025')
    expect(shown('3.5.', -210)).toBe('5.10.2025')
    expect(shown('5月3日', -210)).toBe('2025年10月5日')
    expect(shown('3 May', -210, null)).toBe('5 October')
  })
  test('only the years', () => {
    expect(dayToHide('3 May 2026', EU).shown('year')).toBe('2026')
    expect(dayToHide('28 December 2025 to 3 January 2026', EU).shown('year')).toBe('2025–2026')
    expect(dayToHide('3 May', EU).shown('year')).toBeNull()
  })
})

test('every date of the test set moves there and back again', () => {
  const m = new Maker(randomFrom(7))
  let count = 0
  for (const { kind, text, value } of chosenTexts()) {
    if (kind !== 'date' || value === null) continue
    const words = text.slice(value.start, value.end).replace(/^\p{L}+, (?:den )?/u, '')
    // no case moves by whole years, for a day without a year would stay where it is: 365 and 366 are no weeks
    const any = newMove() + m.int(0, 6)
    const by = any % 365 === 0 || any % 366 === 0 ? any - 2 : any
    const there = moved(words, by)!
    expect(there, words).not.toBe(words)
    // of a month alone, only the month moves
    if (daysIn(words, EU)!.days.every(({ d }) => d !== null)) {
      const [from, to] = [words, there].map((one) => daysOfMeaning(meaningOf(daysIn(one, EU)!, 2026)))
      const years = yearsOf(daysIn(words, EU)!) !== ''
      if (years) expect(to!.map((day, i) => day - from![i]!), `${words} → ${there}`).toEqual(from!.map(() => by))
      // the same day, and not always the same words: `14-May` does not say that it writes `05-Aug`
      if (years) expect(daysOfMeaning(meaningOf(daysIn(moved(there, -by)!, EU)!, 2026)), `${words} → ${there}`).toEqual(from!)
    }
    count++
  }
  expect(count).toBe(200)
})

describe('a case keeps what a day meant', () => {
  test('and shows the same again, however far away', () => {
    const day = dayToHide('04/05/2026', { monthFirst: true, year: null })
    expect(shownOfKept(day.kept, -7)).toBe('2026-03-29')
    expect(day.shown(-7)).toBe('2026-03-29')
    expect(shownOfKept('someday', -7)).toBeNull()
  })
  test('by how much they move: whole weeks, 3 to 104 of them, back in time, so that a month alone always is another one', () => {
    const all = Array.from({ length: 500 }, newMove)
    expect(all.every((days) => days % 7 === 0 && days <= -21 && days >= -728)).toBe(true)
    expect(moved('Juni 1959', -21)).toBe('Mai 1959')
    expect(new Set(all).size).toBeGreaterThan(80)
  })
  test('a day that a model has worked out goes back by the same', () => {
    expect(trueDay({ number: 0, shown: '26 April 2026' }, -21)).toBe('17 May 2026')
    expect(trueDay({ number: 0, shown: '2026-04-05' }, -21)).toBe('2026-04-26')
    expect(trueDay({ number: 1, shown: '04/05/2026' }, -21)).toBe('04/26/2026')
    expect(trueDay({ number: 0, shown: 'soon' }, -21)).toBeUndefined()
    expect(trueDay({ number: 0 }, -21)).toBeUndefined()
  })
  test('29 February lies between two days in some years only, and then the year is said', () => {
    const near = daysOfMeaning('2027-03-01')
    // 366 days later than 1 March 2027 is 1 March 2028, and than 1 March 2026 it is 2 March 2027
    expect(withYearThatCounts('10 March', false, near, -371)).toBe(new Date().getUTCFullYear() === 2027 ? '10 March' : '10 March 2027')
    expect(withYearThatCounts('10 March 2025', false, near, -371)).toBe('10 March 2025')
    expect(withYearThatCounts('10 March', false, [], -371)).toBe('10 March')
  })
})

test('for a tool that takes a date', () => {
  expect(isoDay('3 May 2026')).toBe('2026-05-03')
  expect(isoDay('25/12/2026')).toBe('2026-12-25')
  expect(isoDay('5. März 2026')).toBe('2026-03-05')
  // April or May
  expect(isoDay('04/05/2026')).toBeNull()
  expect(isoDay('3 May')).toBeNull()
  expect(isoDay('May 2026')).toBeNull()
  expect(isoDay('3–10 May 2026')).toBeNull()
})
