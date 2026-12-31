/** The days of a plan that is moved: weekends, public holidays, and the dates that a template of Asana asks for (ACT-10, #2144). */
import { describe, expect, test } from 'bun:test'
import { datesFor } from '../asana/projects.ts'
import { daysAfter, freeFrom, isDay, isWeekend, offFree, workdayFrom } from '../days.ts'

describe('days', () => {
  test('are written with four, two and two digits, and are in the calendar', () => {
    for (const day of ['2027-05-01', '2028-02-29', '0001-01-01']) expect([day, isDay(day)]).toEqual([day, true])
    for (const day of ['2027-02-29', '2027-13-01', '2027-5-1', '01.05.2027', '2027-05-01T00:00:00Z', '', null, 20270501]) expect([day, isDay(day)]).toEqual([day, false])
  })
  test('go on over the end of a month and a year, and over the change to summer time', () => {
    expect([daysAfter('2027-12-31', 1), daysAfter('2028-02-28', 1), daysAfter('2027-03-27', 2), daysAfter('2027-03-01', -1)]).toEqual(['2028-01-01', '2028-02-29', '2027-03-29', '2027-02-28'])
  })
  test('Saturday and Sunday are the weekend', () => {
    expect(['2027-05-07', '2027-05-08', '2027-05-09', '2027-05-10'].map(isWeekend)).toEqual([false, true, true, false])
  })
})

describe('the next day of work', () => {
  test('goes over a holiday, and over the weekend behind it', () => {
    const free = freeFrom(['2027-05-06', '2027-05-07', '2027-05-10'])
    expect([workdayFrom('2027-05-05', free), workdayFrom('2027-05-06', free), workdayFrom('2027-05-08', free)]).toEqual(['2027-05-05', '2027-05-11', '2027-05-11'])
  })
  test('is a Saturday where people work on Saturdays', () => {
    expect(workdayFrom('2027-05-07', freeFrom(['2027-05-07'], true))).toBe('2027-05-08')
  })
  test('ends with a word when nobody ever works', () => {
    const days = Array.from({ length: 400 }, (_, index) => daysAfter('2027-01-01', index))
    expect(() => workdayFrom('2027-01-01', freeFrom(days))).toThrow(/no day of work within a year/)
  })
  test('refuses a free day that is none', () => {
    expect(() => freeFrom(['1 May'])).toThrow(/"1 May" is no day/)
  })
})

describe('a task on a free day', () => {
  const free = freeFrom(['2027-05-06', '2027-05-17'])
  test('stays when only its span goes over a free day, and when it lies on a weekend that nobody named', () => {
    expect(offFree({ start: '2027-05-05', due: '2027-05-07' }, free)).toBeNull()
    expect(offFree({ start: null, due: '2027-05-08' }, free)).toBeNull()
    expect(offFree({ start: null, due: null }, free)).toBeNull()
  })
  test('begins or ends on the next day of work', () => {
    expect(offFree({ start: '2027-05-06', due: '2027-05-12' }, free)).toEqual({ start: '2027-05-07', due: '2027-05-12' })
    expect(offFree({ start: '2027-05-10', due: '2027-05-17' }, free)).toEqual({ start: '2027-05-10', due: '2027-05-18' })
    expect(offFree({ start: null, due: '2027-05-06' }, free)).toEqual({ start: null, due: '2027-05-07' })
  })
  test('never ends before it begins', () => {
    const both = freeFrom(['2027-05-06', '2027-05-07'])
    expect(offFree({ start: '2027-05-06', due: '2027-05-07' }, both)).toEqual({ start: '2027-05-10', due: '2027-05-10' })
    expect(offFree({ start: '2027-05-06', due: '2027-05-08' }, both)).toEqual({ start: '2027-05-10', due: '2027-05-10' })
  })
})

describe('the dates of a template', () => {
  const template = { name: 'Shop opening', dates: [{ gid: '1', name: 'Project Start Date' }, { gid: '77', name: 'Opening day' }] }
  test('the beginning, the end and every other one go to their numbers', () => {
    expect(datesFor(template, { start: '2027-04-12', dates: [{ name: 'opening DAY', day: '2027-05-10' }] })).toEqual([{ gid: '1', value: '2027-04-12' }, { gid: '77', value: '2027-05-10' }])
    expect(datesFor({ name: 'A', dates: [{ gid: '2', name: 'Project Due Date' }] }, { due: '2027-05-10' })).toEqual([{ gid: '2', value: '2027-05-10' }])
    expect(datesFor(template, { dates: [{ name: '1', day: '2027-04-12' }, { name: '77', day: '2027-05-10' }] })).toHaveLength(2)
    expect(datesFor({ name: 'A', dates: [] }, {})).toEqual([])
  })
  test('one that is missing or that the template does not have is said with those that it has', () => {
    expect(() => datesFor(template, { start: '2027-04-12' })).toThrow(/needs a day for "Opening day"/)
    expect(() => datesFor(template, { start: '2027-04-12', dates: [{ name: 'Last day', day: '2027-05-10' }] })).toThrow(/asks for no date "Last day". It has "Project Start Date \(1\)"/)
    expect(() => datesFor(template, { due: '2027-04-12' })).toThrow(/no date for the end of the project/)
    expect(() => datesFor({ name: 'A', dates: [{ gid: '5', name: 'Day' }, { gid: '6', name: 'day' }] }, { dates: [{ name: 'Day', day: '2027-04-12' }] })).toThrow(/has more than one date "Day"/)
  })
})
