import { describe, expect, it } from 'bun:test'
import { describeCron, weekdayNames } from '../utils'

// `/schedule mon and wed at 14:30 …` showed "At 14:30 (weekday: 1,3)" and a Sunday task
// "At 08:00 (weekday: 0)": the days are now named.
describe('describeCron names the days of a schedule', () => {
  it('names one day, several days and ranges, Monday first', () => {
    expect(describeCron('30 14 * * 1,3')).toBe('Mondays and Wednesdays at 14:30')
    expect(describeCron('0 8 * * 0')).toBe('Sundays at 08:00')
    expect(describeCron('0 8 * * 7')).toBe('Sundays at 08:00')
    expect(describeCron('0 9 * * 2-4')).toBe('Tuesdays, Wednesdays and Thursdays at 09:00')
    expect(describeCron('0 9 * * 0,1')).toBe('Mondays and Sundays at 09:00')
    expect(describeCron('0 9 * * MON,FRI')).toBe('Mondays and Fridays at 09:00')
    expect(describeCron('0 9 * * 5-7')).toBe('Fridays, Saturdays and Sundays at 09:00')
  })

  it('keeps the existing wording for daily, weekdays, weekends and monthly', () => {
    expect(describeCron('0 9 * * *')).toBe('Daily at 09:00')
    expect(describeCron('0 9 * * 1-5')).toBe('Weekdays at 09:00')
    expect(describeCron('0 9 * * 0,6')).toBe('Weekends at 09:00')
    expect(describeCron('0 9 15 * *')).toBe('Monthly on day 15 at 09:00')
  })

  it('shows a day field it cannot read as it is', () => {
    expect(weekdayNames('*/2')).toBeNull()
    expect(weekdayNames('5L')).toBeNull()
    expect(weekdayNames('1#2')).toBeNull()
    expect(weekdayNames('8')).toBeNull()
    expect(describeCron('0 9 * * 1#2')).toBe('At 09:00 (weekday: 1#2)')
  })
})
