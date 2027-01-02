/**
 * The public holidays that a schedule can leave out (FLW-1), against what the countries publish. The whole list, for all places and from 2024 to 2040, was
 * compared with an independent one when it was written (docs/agents/schedules.md).
 */
import { describe, expect, test } from 'bun:test'
import { easterOf, holidayCalendars, holidayOn, holidaysOf, isHolidayPlace } from '../index.ts'

const inYear = (place: string, year: number): string => holidaysOf(place, year).map((day) => day.slice(5)).join(' ')
const dayOf = (day: string): number => Date.parse(`${day}T00:00Z`)

test('Easter, as the churches have it', () => {
  // the earliest and the latest one of these years are among them
  expect([1818, 1961, 2000, 2008, 2024, 2025, 2026, 2027, 2038, 2100].map((year) => new Date(easterOf(year)).toISOString().slice(0, 10))).toEqual(
    ['1818-03-22', '1961-04-02', '2000-04-23', '2008-03-23', '2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28', '2038-04-25', '2100-03-28'])
})

describe('Germany', () => {
  test('nine days are the same in every state', () => {
    const all = holidayCalendars().find(({ id }) => id === 'de')!.regions.map(({ id }) => holidaysOf(id, 2027))
    expect(all).toHaveLength(17)
    expect(all.reduce((common, days) => common.filter((day) => days.includes(day)))).toEqual(['2027-01-01', '2027-03-26', '2027-03-29', '2027-05-01', '2027-05-06', '2027-05-17', '2027-10-03', '2027-12-25', '2027-12-26'])
  })
  test('the states add their own ones, some of them only since a certain year', () => {
    expect(inYear('de-be', 2027)).toBe('01-01 03-08 03-26 03-29 05-01 05-06 05-17 10-03 12-25 12-26')
    expect(inYear('de-by', 2027)).toBe('01-01 01-06 03-26 03-29 05-01 05-06 05-17 05-27 08-15 10-03 11-01 12-25 12-26')
    expect(inYear('de-by-e', 2027)).not.toContain('08-15')
    expect(inYear('de-sn', 2027)).toBe('01-01 03-26 03-29 05-01 05-06 05-17 10-03 10-31 11-17 12-25 12-26')
    expect([2022, 2023].map((year) => inYear('de-mv', year).includes('03-08'))).toEqual([false, true])
    expect([2018, 2019].map((year) => inYear('de-th', year).includes('09-20'))).toEqual([false, true])
    // days that Berlin has kept once
    expect([2024, 2025, 2026].map((year) => inYear('de-be', year).includes('05-08'))).toEqual([false, true, false])
    expect([2027, 2028, 2029].map((year) => inYear('de-be', year).includes('06-17'))).toEqual([false, true, false])
  })
  test('repentance and prayer is the Wednesday before the last Sunday of the church year', () => {
    expect([2024, 2025, 2026, 2027, 2028].map((year) => holidaysOf('de-sn', year).find((day) => day.slice(5) > '11-10' && day.slice(5) < '11-30'))).toEqual(['2024-11-20', '2025-11-19', '2026-11-18', '2027-11-17', '2028-11-22'])
  })
})

test('the United Kingdom as gov.uk has published it: a day on a weekend moves on to the next working day', () => {
  const working = (place: string, year: number) => holidaysOf(place, year).filter((day) => ![0, 6].includes(new Date(day).getUTCDay())).map((day) => day.slice(5)).join(' ')
  expect(working('gb-eaw', 2027)).toBe('01-01 03-26 03-29 05-03 05-31 08-30 12-27 12-28')
  expect(working('gb-eaw', 2028)).toBe('01-03 04-14 04-17 05-01 05-29 08-28 12-25 12-26')
  expect(working('gb-sct', 2026)).toBe('01-01 01-02 04-03 05-04 05-25 06-15 08-03 11-30 12-25 12-28')
  expect(working('gb-sct', 2028)).toBe('01-03 01-04 04-14 05-01 05-29 08-07 11-30 12-25 12-26')
  expect(working('gb-nir', 2026)).toBe('01-01 03-17 04-03 04-06 05-04 05-25 07-13 08-31 12-25 12-28')
})

test('the United States as opm.gov has published it: Saturday goes to Friday, also over the turn of the year, and Sunday to Monday', () => {
  const working = (year: number) => holidaysOf('us', year).filter((day) => ![0, 6].includes(new Date(day).getUTCDay())).map((day) => day.slice(5)).join(' ')
  expect(working(2026)).toBe('01-01 01-19 02-16 05-25 06-19 07-03 09-07 10-12 11-11 11-26 12-25')
  expect(working(2027)).toBe('01-01 01-18 02-15 05-31 06-18 07-05 09-06 10-11 11-11 11-25 12-24 12-31')
  expect(holidayOn('us', dayOf('2027-12-31'))).toEqual({ en: 'New Year’s Day', de: 'Neujahr' })
})

test('days that are special in other countries', () => {
  // the King's Day is no Sunday, and the day of the liberation is free every five years
  expect([2025, 2026, 2027].map((year) => holidaysOf('nl', year).filter((day) => /-(04-2[67]|05-05)$/.test(day)))).toEqual([['2025-04-26', '2025-05-05'], ['2026-04-27'], ['2027-04-27']])
  // Italy has the 4th of October again, Poland the 24th of December, and Denmark no Great Prayer Day any more
  expect([2025, 2026].map((year) => inYear('it-all', year).includes('10-04'))).toEqual([false, true])
  expect([2024, 2025].map((year) => inYear('pl', year).includes('12-24'))).toEqual([false, true])
  expect(inYear('dk', 2027)).toBe('01-01 03-25 03-26 03-28 03-29 05-06 05-16 05-17 12-25 12-26')
  // Midsummer is a Saturday, and Saint Brigid is the first Monday of February unless the 1st is a Friday
  expect([2026, 2027].map((year) => holidaysOf('se', year).find((day) => day.slice(5) > '06-15' && day.slice(5) < '06-30'))).toEqual(['2026-06-20', '2027-06-26'])
  expect([2026, 2027, 2030].map((year) => holidaysOf('ie', year)[1])).toEqual(['2026-02-02', '2027-02-01', '2030-02-01'])
  // Glarus moves its day when it would be in the Holy Week
  expect([2026, 2027, 2031].map((year) => holidaysOf('ch-gl', year).find((day) => day.slice(5) > '03-31' && day.slice(5) < '04-15' && new Date(day).getUTCDay() === 4))).toEqual(['2026-04-09', '2027-04-01', '2031-04-03'])
})

test('every place has its days in every year, each once, and each with a name in both languages', () => {
  const places = holidayCalendars().flatMap(({ id, regions }) => (regions.length === 0 ? [id] : regions.map((one) => one.id)))
  expect(places.length).toBeGreaterThan(60)
  expect(new Set(places).size).toBe(places.length)
  for (const place of places) {
    expect([place, isHolidayPlace(place)]).toEqual([place, true])
    for (let year = 2026; year <= 2045; year++) {
      const days = holidaysOf(place, year)
      expect([place, year, days.length >= 7 && days.length <= 20, new Set(days).size]).toEqual([place, year, true, days.length])
      for (const day of days) {
        const name = holidayOn(place, dayOf(day))
        expect([place, day, Boolean(name?.en && name.de)]).toEqual([place, day, true])
      }
    }
  }
})

test('a country with regions is no place by itself, and what is not known has no holiday', () => {
  expect(['de', 'ch', 'xx', 'de-xx', 'at-w', ''].map(isHolidayPlace)).toEqual([false, false, false, false, false, false])
  expect(holidayOn('de', dayOf('2027-01-01'))).toBeNull()
  expect(holidayOn('de-be', dayOf('2027-01-02'))).toBeNull()
})

test('years that are over keep the days that they had: for 2016 to 2031 compared with an independent list, and here is what a law or an event has changed', () => {
  const places = holidayCalendars().flatMap(({ id, regions }) => (regions.length === 0 ? [id] : regions.map((one) => one.id)))
  const withDay = (day: string): string => places.filter((place) => holidayOn(place, dayOf(day)) !== null).join(' ')
  // 500 years of the Reformation: once in all of Germany, and since then in the north too
  expect([2016, 2017, 2018].map((year) => withDay(`${year}-10-31`).match(/de-/g)!.length)).toEqual([5, 17, 9])
  expect([2019, 2020, 2021, 2025].map((year) => holidayOn('de-be', dayOf(`${year}-05-08`)) !== null)).toEqual([false, true, false, true])
  expect([2022, 2023, 2024].map((year) => holidaysOf('dk', year).length)).toEqual([11, 11, 10])
  expect(holidayOn('dk', dayOf('2023-05-05'))).toEqual({ en: 'Great Prayer Day', de: 'Großer Gebetstag' })
  expect([inYear('gb-eaw', 2020), inYear('gb-eaw', 2022), inYear('gb-eaw', 2023)]).toEqual([
    '01-01 04-10 04-13 05-08 05-25 08-31 12-25 12-26 12-28', '01-01 01-03 04-15 04-18 05-02 06-02 06-03 08-29 09-19 12-25 12-26 12-27', '01-01 01-02 04-07 04-10 05-01 05-08 05-29 08-28 12-25 12-26'])
  expect([withDay('2022-03-18'), withDay('2018-11-12'), withDay('2018-05-09'), withDay('2019-05-09')]).toEqual(['ie', 'ca pl us', '', 'lu'])
  expect([2020, 2021].map((year) => holidaysOf('ca', year).includes(`${year}-09-30`))).toEqual([false, true])
})
