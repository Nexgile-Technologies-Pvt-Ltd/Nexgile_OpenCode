import { describe, expect, it } from 'bun:test'
import { describeSchedule } from './schedule-describe.ts'

describe('describeSchedule (PRJ-06: the schedule in words)', () => {
  it('reads the common schedules', () => {
    expect(describeSchedule('0 9 * * 1-5')).toEqual({ kind: 'weekdays', time: '09:00' })
    expect(describeSchedule('0 2 * * *')).toEqual({ kind: 'daily', time: '02:00' })
    expect(describeSchedule('30 9 * * 1')).toEqual({ kind: 'weekly', days: [1], time: '09:30' })
    expect(describeSchedule('0 18 * * 0,6')).toEqual({ kind: 'weekly', days: [0, 6], time: '18:00' })
    expect(describeSchedule('0 9 * * 0-6')).toEqual({ kind: 'daily', time: '09:00' })
    expect(describeSchedule('5 * * * *')).toEqual({ kind: 'hourly', minute: 5 })
    expect(describeSchedule('* * * * *')).toEqual({ kind: 'everyMinute' })
    expect(describeSchedule('*/15 * * * *')).toEqual({ kind: 'everyMinutes', minutes: 15 })
    expect(describeSchedule('0 0 1 * *')).toEqual({ kind: 'monthly', day: 1, time: '00:00' })
  })

  it('treats 7 as Sunday', () => {
    expect(describeSchedule('0 9 * * 7')).toEqual({ kind: 'weekly', days: [0], time: '09:00' })
  })

  it('a Once task is described by its time', () => {
    expect(describeSchedule('0 9 25 12 *', '2026-12-25T09:00:00.000Z')).toEqual({ kind: 'once', at: Date.parse('2026-12-25T09:00:00.000Z') })
  })

  it('AUT-2: a task without times of its own says so', () => {
    for (const none of [undefined, '', '  ']) expect(describeSchedule(none)).toEqual({ kind: 'none' })
  })

  it('anything else is shown as the cron itself', () => {
    expect(describeSchedule('0 9 1-7 * 1')).toEqual({ kind: 'custom', cron: '0 9 1-7 * 1' })
    expect(describeSchedule('0 9-17 * * *')).toEqual({ kind: 'custom', cron: '0 9-17 * * *' })
    expect(describeSchedule('0 9 * 6 *')).toEqual({ kind: 'custom', cron: '0 9 * 6 *' })
    expect(describeSchedule('nonsense')).toEqual({ kind: 'custom', cron: 'nonsense' })
  })
})
