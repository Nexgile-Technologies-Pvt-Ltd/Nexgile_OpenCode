import { describe, expect, it } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import { computeNextRuns, cronProblem, describeCron, editedAutomationNote, historyRowText, upcomingRuns, weekdayNames } from '../utils'

setupI18n()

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

// "*/5 9-17 * * 1-5" was described as "Every 5 minutes"
describe('describeCron leaves nothing out', () => {
  it('names the days of a schedule that repeats within the day', () => {
    expect(describeCron('*/5 * * * *')).toBe('Every 5 minutes')
    expect(describeCron('*/5 * * * 1-5')).toBe('Every 5 minutes on weekdays')
    expect(describeCron('* * * * 0,6')).toBe('Every minute on weekends')
    expect(describeCron('5 * * * 1')).toBe('Every hour at :05 on Mondays')
  })

  it('shows a schedule it has no words for as it is', () => {
    for (const cron of ['*/5 9-17 * * 1-5', '0 9,14 * * *', '0-30 9 * * *', '61 9 * * *', '0 25 * * *', '0 9 1 1 *', '5 * 1 * *', '0 9 1 * 1']) expect(describeCron(cron)).toBe(cron)
  })
})

// The form refused `0 9 * * MON`, which runs, and took "Daily at 09:99" and February 31
describe('cronProblem', () => {
  it('finds nothing wrong with what the scheduler runs', () => {
    for (const cron of ['0 9 * * 1-5', '0 9 * * MON', '*/7 * * * *', '0 0 29 2 *', '0 9 * JAN,JUL *', '0 9 * * 7', ' 0 9 * * * ']) expect(cronProblem(cron)).toBeNull()
  })

  it('names the part that cannot be read, and too few or too many parts', () => {
    expect(cronProblem('99 9 * * *')).toEqual({ kind: 'field', field: 0, value: '99' })
    expect(cronProblem('0 24 * * *')).toEqual({ kind: 'field', field: 1, value: '24' })
    expect(cronProblem('0 9 * * 8')).toEqual({ kind: 'field', field: 4, value: '8' })
    for (const cron of ['', '0 9 * *', '@daily', '0 0 9 * * *']) expect(cronProblem(cron)).toEqual({ kind: 'parts' })
  })

  it('says of a date that does not exist that it never runs', () => {
    expect(cronProblem('0 0 31 2 *')).toEqual({ kind: 'never' })
  })
})

describe('computeNextRuns', () => {
  it('follows the clock of the task', () => {
    const [kolkata] = computeNextRuns('0 9 * * *', 1, 'Asia/Kolkata')
    expect([kolkata!.getUTCHours(), kolkata!.getUTCMinutes()]).toEqual([3, 30])
  })
})

describe('upcomingRuns: when an automation runs next', () => {
  const now = Date.parse('2026-12-24T10:00:00Z')

  it('lists none while it is turned off', () => {
    expect(upcomingRuns({ enabled: true, cron: '*/5 * * * *' })).toHaveLength(3)
    expect(upcomingRuns({ enabled: false, cron: '*/5 * * * *' })).toEqual([])
    expect(upcomingRuns({ enabled: false, cron: '30 14 24 12 *', runAt: '2026-12-24T14:30:00Z' }, 3, now)).toEqual([])
  })

  it('lists the one time of a Once task, while it is still to come', () => {
    const once = { enabled: true, cron: '30 14 24 12 *', runAt: '2026-12-24T14:30:00Z' }
    expect(upcomingRuns(once, 3, now)).toEqual([new Date('2026-12-24T14:30:00Z')])
    expect(upcomingRuns(once, 3, Date.parse('2026-12-24T15:00:00Z'))).toEqual([])
  })
})

// Two automations at the same time: the agent asked which one was meant, although Edit was pressed on the page of one
describe('editedAutomationNote', () => {
  it('names the entry of automations.json that the person looks at', () => {
    const note = editedAutomationNote({ id: 'f5fbef', name: 'Count "services" Copy', event: 'SchedulerTick', matcherIndex: 2 })
    expect(note).toContain('"Count \\"services\\" Copy"')
    expect(note).toContain('id "f5fbef", entry 3 under "SchedulerTick"')
  })
})

describe('historyRowText', () => {
  const t = (key: string, values: Record<string, unknown>) => `${key} ${values.reason}`

  it('says why a prompt failed, and which prompt ran when it did not', () => {
    expect(historyRowText({ ok: false, prompt: 'Say OK.', error: 'Connection Error: Could not reach the AI service.' }, t)).toBe('Connection Error: Could not reach the AI service.')
    expect(historyRowText({ ok: false, prompt: 'Say OK.' }, t)).toBe('Say OK.')
    expect(historyRowText({ ok: true, prompt: 'Say OK.' }, t)).toBe('Say OK.')
    expect(historyRowText({ ok: true, prompt: 'Say OK.', skipped: 'project archived' }, t)).toBe('automations.skippedSummary project archived')
  })

  it('names the webhook or the script of a run', () => {
    expect(historyRowText({ ok: false, webhook: { method: 'POST', url: 'https://hooks.example.test/a', attempts: 3 } }, t)).toBe('Webhook POST https://hooks.example.test/a (3 attempts)')
    expect(historyRowText({ ok: false, script: { script: 'check.sh', exitCode: 2 } }, t)).toBe('Script check.sh (exit 2)')
  })
})
