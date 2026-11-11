import { describe, expect, it } from 'bun:test'
import { Cron } from 'croner'
import { buildScheduleDraft, DEFAULT_SCHEDULE_CRON, parseScheduleText } from './schedule-text.ts'

// COW-02: `/schedule every weekday at 9 summarise new issues` fills both the schedule and the prompt.

describe('parseScheduleText', () => {
  const cases: Array<[string, string, string]> = [
    ['every weekday at 9 summarise new issues', '0 9 * * 1-5', 'summarise new issues'],
    ['0 9 * * 1-5 summarise', '0 9 * * 1-5', 'summarise'],
    ['every minute ping', '* * * * *', 'ping'],
    ['every 15 minutes check the build', '*/15 * * * *', 'check the build'],
    ['hourly ping', '0 * * * *', 'ping'],
    ['every 2 hours sync', '0 */2 * * *', 'sync'],
    ['daily at 9:30pm, write the digest', '30 21 * * *', 'write the digest'],
    ['mon and wed at 10am review PRs', '0 10 * * 1,3', 'review PRs'],
    ['every Monday at noon to plan the week', '0 12 * * 1', 'plan the week'],
    ['on weekends at 10 water the plants', '0 10 * * 0,6', 'water the plants'],
    ['every morning standup notes', '0 9 * * *', 'standup notes'],
    ['every evening wrap up', '0 18 * * *', 'wrap up'],
    ['monthly on the 15th at 8 send invoices', '0 8 15 * *', 'send invoices'],
    ['every month report', '0 9 1 * *', 'report'],
    ['at 7 coffee', '0 7 * * *', 'coffee'],
    ['each day at midnight backup', '0 0 * * *', 'backup'],
    ['weekdays: triage', '0 9 * * 1-5', 'triage'],
    ['every friday', '0 9 * * 5', ''],
  ]
  for (const [text, cron, prompt] of cases) {
    it(`reads "${text}"`, () => {
      const parsed = parseScheduleText(text)
      expect(parsed?.cron).toBe(cron)
      expect(parsed?.prompt).toBe(prompt)
      // Every result is a cron the scheduler accepts
      expect(() => new Cron(parsed!.cron, { paused: true })).not.toThrow()
    })
  }

  it('returns null when the text does not start with a schedule', () => {
    expect(parseScheduleText('summarise new issues')).toBeNull()
    expect(parseScheduleText('Monitor the logs')).toBeNull()
    expect(parseScheduleText('')).toBeNull()
  })

  it('refuses times and intervals that do not exist', () => {
    expect(parseScheduleText('every friday at 25 x')).toBeNull()
    expect(parseScheduleText('every 90 minutes x')).toBeNull()
    expect(parseScheduleText('daily at 13pm x')).toBeNull()
  })
})

describe('a time before the days', () => {
  it('reads the days after the time and keeps them out of the prompt', () => {
    expect(parseScheduleText('at 9pm every day back up the database')).toMatchObject({ cron: '0 21 * * *', prompt: 'back up the database' });
    expect(parseScheduleText('at 9 on weekdays triage')).toMatchObject({ cron: '0 9 * * 1-5', prompt: 'triage' });
    expect(parseScheduleText('at 7:30 every monday plan the week')).toMatchObject({ cron: '30 7 * * 1', prompt: 'plan the week' });
    // A time alone still means every day.
    expect(parseScheduleText('at 9 send the digest')).toMatchObject({ cron: '0 9 * * *', prompt: 'send the digest' });
  });
});

describe('buildScheduleDraft', () => {
  it('fills both the schedule and the prompt from the text', () => {
    expect(buildScheduleDraft('every weekday at 9 summarise new issues', { title: 'Triage', userMessages: ['hi'] })).toEqual({
      name: '',
      prompt: 'summarise new issues',
      cron: '0 9 * * 1-5',
      scheduleFromText: true,
    })
  })

  it('takes the prompt from the conversation when the text has only a schedule or nothing', () => {
    const conversation = { title: 'Release notes', userMessages: ['Draft the release notes for v2', '/compact', '  '] }
    expect(buildScheduleDraft('every friday at 4pm', conversation)).toEqual({
      name: 'Release notes',
      prompt: 'Draft the release notes for v2',
      cron: '0 16 * * 5',
      scheduleFromText: true,
    })
    expect(buildScheduleDraft('', conversation)).toEqual({
      name: 'Release notes',
      prompt: 'Draft the release notes for v2',
      cron: DEFAULT_SCHEDULE_CRON,
      scheduleFromText: false,
    })
  })

  it('uses text without a schedule as the prompt, on the default schedule', () => {
    expect(buildScheduleDraft('check the build', {})).toEqual({
      name: '',
      prompt: 'check the build',
      cron: DEFAULT_SCHEDULE_CRON,
      scheduleFromText: false,
    })
    expect(buildScheduleDraft('', {}).prompt).toBe('')
  })

  // COW-02-11: the reader is English only. Text in another language reads no schedule: the
  // whole text is the prompt, on the default schedule (the form then says so).
  it('reads no schedule from text in another language and keeps it as the prompt', () => {
    for (const text of ['毎朝9時 レポートを書く', 'jeden Morgen um 9 Bericht schreiben', '每天早上9点 写报告']) {
      expect(parseScheduleText(text)).toBeNull()
      expect(buildScheduleDraft(text, {})).toEqual({ name: '', prompt: text, cron: DEFAULT_SCHEDULE_CRON, scheduleFromText: false })
    }
  })
})
