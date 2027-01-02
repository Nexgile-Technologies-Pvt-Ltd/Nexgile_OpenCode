import { describe, expect, it } from 'bun:test'
import { Cron } from 'croner'
import { buildScheduleDraft, DEFAULT_SCHEDULE_CRON, parseOnceText, parseScheduleText } from './schedule-text.ts'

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

// "/schedule tomorrow at 5pm send the report" opened a repeating task on weekdays at 9:00 with
// "tomorrow at 5pm" left in its prompt. One-time phrases now open the form on Once.
describe('parseOnceText (one-time schedules)', () => {
  it('counts from now in the hour that comes twice when the clocks go back', () => {
    const before = process.env.TZ;
    process.env.TZ = 'Europe/Berlin';
    try {
      // 02:10 for the second time: half an hour later is 02:40 for the second time, not the one that has passed
      expect(parseOnceText('in 30 minutes check the build', new Date('2027-10-31T01:10:20Z'))!.runAt.toISOString()).toBe('2027-10-31T01:40:00.000Z');
      // Days later it is the same time of day, though one of them had 25 hours, or 23; 24 hours later is 24 hours later
      expect(parseOnceText('in 2 days follow up', new Date('2027-10-30T07:00:20Z'))!.runAt.toISOString()).toBe('2027-11-01T08:00:00.000Z');
      expect(parseOnceText('in 1 day follow up', new Date('2027-03-27T08:00:20Z'))!.runAt.toISOString()).toBe('2027-03-28T07:00:00.000Z');
      expect(parseOnceText('in 24 hours follow up', new Date('2027-03-27T08:00:20Z'))!.runAt.toISOString()).toBe('2027-03-28T08:00:00.000Z');
      // The 31st and five days, over a month with 30 and the turn of a year
      expect(parseOnceText('in 31 days follow up', new Date('2027-12-01T08:00:20Z'))!.runAt.toISOString()).toBe('2028-01-01T08:00:00.000Z');
    } finally {
      if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
    }
  });

  // Friday 13 November 2026, 14:40 on this computer's clock
  const now = new Date(2026, 10, 13, 14, 40, 25)
  const local = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()]

  it('reads tomorrow, today and tonight, with or without a time', () => {
    const tomorrow5 = parseOnceText('tomorrow at 5pm send the report', now)!
    expect(local(tomorrow5.runAt)).toEqual([2026, 11, 14, 17, 0, 0])
    expect(tomorrow5.prompt).toBe('send the report')
    expect(tomorrow5.scheduleText).toBe('tomorrow at 5pm')
    expect(local(parseOnceText('tomorrow check the build', now)!.runAt)).toEqual([2026, 11, 14, 9, 0, 0])
    expect(local(parseOnceText('at 17:30 tomorrow: deploy', now)!.runAt)).toEqual([2026, 11, 14, 17, 30, 0])
    expect(parseOnceText('at 17:30 tomorrow: deploy', now)!.prompt).toBe('deploy')
    expect(local(parseOnceText('today at 16:00 ping me', now)!.runAt)).toEqual([2026, 11, 13, 16, 0, 0])
    expect(local(parseOnceText('tonight at 9 back up the database', now)!.runAt)).toEqual([2026, 11, 13, 21, 0, 0])
    expect(local(parseOnceText('tonight', now)!.runAt)).toEqual([2026, 11, 13, 20, 0, 0])
    expect(local(parseOnceText('once tomorrow at noon lunch reminder', now)!.runAt)).toEqual([2026, 11, 14, 12, 0, 0])
  })

  it('reads "in N minutes / hours / days" from now', () => {
    expect(local(parseOnceText('in 30 minutes check the deploy', now)!.runAt)).toEqual([2026, 11, 13, 15, 10, 0])
    expect(local(parseOnceText('in 2 hours rerun the tests', now)!.runAt)).toEqual([2026, 11, 13, 16, 40, 0])
    expect(local(parseOnceText('in 3 days follow up', now)!.runAt)).toEqual([2026, 11, 16, 14, 40, 0])
    expect(parseOnceText('in 2 hours rerun the tests', now)!.prompt).toBe('rerun the tests')
  })

  it('leaves repeating schedules and plain text alone', () => {
    for (const text of ['every day at 9 summarise', 'at 9 check mail', 'weekdays at 9', 'check the build', 'in the morning do it', 'tomorrowland plans', 'in 0 minutes']) {
      expect([text, parseOnceText(text, now)]).toEqual([text, null])
    }
    expect(parseOnceText('tomorrow at 25:00 x', now)).toBeNull()
  })

  it('makes the draft a Once task', () => {
    const draft = buildScheduleDraft('tomorrow at 5pm send the report', {}, now)
    expect(draft.prompt).toBe('send the report')
    expect(draft.scheduleFromText).toBe(true)
    expect(local(new Date(draft.runAt!))).toEqual([2026, 11, 14, 17, 0, 0])
    expect(buildScheduleDraft('every weekday at 9 summarise', {}, now).runAt).toBeUndefined()
    // Only a time: the prompt is the conversation's latest request
    expect(buildScheduleDraft('in 2 hours', { title: 'Deploy', userMessages: ['deploy the site'] }, now)).toMatchObject({ name: 'Deploy', prompt: 'deploy the site' })
  })
})
