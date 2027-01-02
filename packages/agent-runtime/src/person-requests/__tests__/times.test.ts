/** By when a person has to get an answer (GRD-2). The days were counted by hand on a calendar. */
import { describe, expect, test } from 'bun:test'
import { REQUEST_KINDS, REQUEST_LAWS, type RequestLaw } from '@nexgile/agent-spec/content-rules'
import { duesOf, heardBy, isDay, isWorkingDay, latestOf, REQUEST_TIMES, sendBy, todayIn } from '../times.ts'

const BERLIN = 'Europe/Berlin', LA = 'America/Los_Angeles', SG = 'Asia/Singapore'
const due = (...args: Parameters<typeof duesOf>) => duesOf(...args)[0]!

describe('the day of the answer', () => {
  test('California: 45 days of the calendar, and once 45 more', () => {
    expect(due(['ccpa'], 'delete', '2027-01-04', LA)).toMatchObject({ law: 'ccpa', due: '2027-02-18', more: '2027-04-04' })
    // February of a leap year has a day more
    expect(due(['ccpa'], 'know', '2028-02-01', LA)).toMatchObject({ due: '2028-03-17', more: '2028-05-01' })
  })
  test('California: 15 working days for no sale, and nobody can take longer', () => {
    // 18 January 2027 is the day of Martin Luther King
    expect(due(['ccpa'], 'no_sale', '2027-01-04', LA)).toMatchObject({ due: '2027-01-26', more: null })
    expect(due(['ccpa'], 'limit', '2027-02-01', LA)).toMatchObject({ due: '2027-02-23' })
    expect(latestOf(duesOf(['ccpa'], 'no_sale', '2027-01-04', LA))).toBeNull()
  })
  test('GDPR: a month, and three months in all. A month that has no such day ends on its last one', () => {
    expect(due(['gdpr'], 'delete', '2027-01-15', BERLIN)).toMatchObject({ due: '2027-02-15', more: '2027-04-15' })
    expect(due(['gdpr'], 'delete', '2027-01-31', BERLIN)).toMatchObject({ due: '2027-02-28', more: '2027-04-30' })
    expect(due(['gdpr'], 'delete', '2027-11-30', BERLIN)).toMatchObject({ due: '2027-12-30', more: '2028-02-29' })
  })
  test('HIPAA and Singapore', () => {
    expect(due(['hipaa'], 'copy', '2027-03-01', LA)).toMatchObject({ due: '2027-03-31', more: '2027-04-30' })
    expect(due(['hipaa'], 'correct', '2027-03-01', LA)).toMatchObject({ due: '2027-04-30', more: '2027-05-30' })
    expect(due(['pdpa-sg'], 'know', '2027-03-01', SG)).toMatchObject({ law: 'pdpa-sg', due: '2027-03-31', more: '2028-02-29' })
  })
  test('a person who lives in two places: the earliest day counts, and the longer time breaks none of the laws', () => {
    const dues = duesOf(['ccpa', 'gdpr'], 'delete', '2027-01-04', BERLIN)
    expect(dues.map(({ law, due: day, more }) => [law, day, more])).toEqual([['gdpr', '2027-02-04', '2027-04-04'], ['ccpa', '2027-02-18', '2027-04-04']])
    // California gives no more than 15 working days, so the month of the GDPR cannot be made longer either
    const sale = duesOf(['gdpr', 'ccpa'], 'no_sale', '2027-01-04', BERLIN)
    expect([sale[0]!.law, sale[0]!.due, latestOf(sale)]).toEqual(['ccpa', '2027-01-26', null])
    // HIPAA gives 30 days and once 30 more, the GDPR up to three months: the first end holds
    expect(latestOf(duesOf(['gdpr', 'hipaa'], 'copy', '2027-03-01', BERLIN))).toBe('2027-04-30')
  })
  test('the set for Singapore in an area in Berlin: its own time, and a law that does not know the right says nothing', () => {
    expect(due(['pdpa-sg'], 'correct', '2027-01-04', BERLIN)).toMatchObject({ law: 'pdpa-sg', due: '2027-02-03' })
    expect(duesOf(['pdpa-sg'], 'delete', '2027-01-04', BERLIN)).toEqual([{ law: null, place: null, due: '2027-02-03', more: '2028-01-04' }])
    expect(duesOf(['pdpa-sg', 'gdpr'], 'delete', '2027-01-04', BERLIN).map(({ law }) => law)).toEqual(['gdpr'])
    expect(duesOf([], 'delete', '2027-01-04', BERLIN)[0]).toMatchObject({ law: null, due: '2027-02-03' })
  })
  test('Australia: 30 days to see and to correct, and to stop advertising. To delete is no right of its own there', () => {
    expect(due(['privacy-au'], 'copy', '2027-01-04', 'Australia/Sydney')).toMatchObject({ law: 'privacy-au', place: 'Privacy Act, Australia, APP 12.4', due: '2027-02-03' })
    expect(due(['privacy-au'], 'correct', '2027-01-04', 'Australia/Sydney')).toMatchObject({ place: 'Privacy Act, Australia, APP 13.5', due: '2027-02-03' })
    expect(due(['privacy-au'], 'no_sale', '2027-01-04', 'Australia/Sydney')).toMatchObject({ place: 'Privacy Act, Australia, APP 7.7', due: '2027-02-03' })
    expect(duesOf(['privacy-au', 'gdpr'], 'delete', '2027-01-04', BERLIN).map(({ law }) => law)).toEqual(['gdpr'])
  })
  test('a law that only a newer version of the Runtime knows says nothing, and the others count as ever', () => {
    const later = 'law_of_later' as RequestLaw
    expect(duesOf(['gdpr', later], 'copy', '2026-12-28', 'Europe/Berlin')).toEqual(duesOf(['gdpr'], 'copy', '2026-12-28', 'Europe/Berlin'))
    expect(duesOf([later], 'copy', '2026-12-28', 'Europe/Berlin')).toEqual(duesOf([], 'copy', '2026-12-28', 'Europe/Berlin'))
  })

  test('each law names a place and a time for each right that it gives', () => {
    for (const law of REQUEST_LAWS) for (const [what, time] of Object.entries(REQUEST_TIMES[law])) {
      expect(REQUEST_KINDS as readonly string[]).toContain(what)
      expect(time.place.length).toBeGreaterThan(5)
      const [first] = duesOf([law], what as 'delete', '2027-01-04', LA)
      expect(first!.due > '2027-01-04').toBeTrue()
      if (first!.more !== null) expect(first!.more > first!.due).toBeTrue()
    }
  })
})

describe('a day on which nobody works', () => {
  test('a weekend and a holiday: the answer goes out on the working day before', () => {
    expect(isWorkingDay('2027-10-03', 'de')).toBeFalse()
    // Good Friday 26 March 2027, and the Monday after Easter
    expect(sendBy('2027-03-26', 'gdpr', BERLIN)).toBe('2027-03-25')
    expect(sendBy('2027-03-29', 'gdpr', BERLIN)).toBe('2027-03-25')
    // in California the same Friday is a working day
    expect(sendBy('2027-03-26', 'ccpa', LA)).toBe('2027-03-26')
    // 4 July 2027 is a Sunday, and the Monday after it is free too
    expect(sendBy('2027-07-05', 'ccpa', LA)).toBe('2027-07-02')
    expect(sendBy('2027-02-18', 'ccpa', LA)).toBe('2027-02-18')
    // of Singapore only weekends are known here
    expect(sendBy('2027-08-09', 'pdpa-sg', SG)).toBe('2027-08-09')
    expect(sendBy('2027-08-08', 'pdpa-sg', SG)).toBe('2027-08-06')
  })
  test('California: the person hears within ten working days that it came', () => {
    expect(heardBy(['ccpa', 'gdpr'], 'delete', '2027-01-04')).toBe('2027-01-19')
    expect([heardBy(['gdpr'], 'delete', '2027-01-04'), heardBy(['ccpa'], 'no_sale', '2027-01-04')]).toEqual([null, null])
  })
  test('the day is the one of the area, and not of the server', () => {
    const now = new Date('2027-01-04T23:30:00Z')
    expect([todayIn(BERLIN, now), todayIn(LA, now), todayIn(SG, now)]).toEqual(['2027-01-05', '2027-01-04', '2027-01-05'])
    expect([isDay('2027-02-28'), isDay('2027-02-29'), isDay('2027-2-1'), isDay('nothing')]).toEqual([true, false, false, false])
  })
})
