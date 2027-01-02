/** The form of a scheduled task as one value, and two changes of one task in one. */
import { describe, expect, test } from 'bun:test'
import { parseAutomationsConfig } from '@/components/automations/types'
import { bothSchedules, sameSchedule, scheduleDraftOf, scheduleText } from '../schedule-draft'

const task = (more: object = {}) => parseAutomationsConfig({
  automations: { SchedulerTick: [{ id: 'a1', name: 'Report', cron: '0 9 * * *', timezone: 'UTC', actions: [{ type: 'prompt', prompt: 'Write it.\n\nSend it.' }], ...more }] },
})[0]!
const github = (event: string) => ({ githubTrigger: { event, filters: [], requireWriteAccess: true } })

describe('what a save says that it began from', () => {
  test('is what stands in the file', () => {
    expect(scheduleDraftOf(task()).stored).toEqual({ name: 'Report', prompt: 'Write it.\n\nSend it.', cron: '0 9 * * *', timezone: 'UTC', runAt: undefined, runMode: undefined, githubTrigger: undefined })
  })
  test('a task without a name has none, though the form shows its first words', () => {
    const draft = scheduleDraftOf(task({ name: undefined }))
    expect(draft.name).not.toBe('')
    expect(draft.stored).not.toHaveProperty('name')
  })
})

describe('the same task', () => {
  test('the days of a form that is for something else do not count', () => {
    const draft = scheduleDraftOf(task())
    expect(sameSchedule(draft, { ...draft, onceAt: '2020-01-01T09:00', prompt: `${draft.prompt}\n` })).toBe(true)
    expect(sameSchedule(draft, { ...draft, repeat: 'once' })).toBe(false)
    expect(sameSchedule(draft, { ...draft, github: { ...draft.github, on: true } })).toBe(false)
  })
})

describe('two changes of one task', () => {
  const begun = scheduleDraftOf(task())
  test('the time of one and the words of the other', () => {
    const theirs = scheduleDraftOf(task({ cron: '0 7 * * *', ...github('pr_opened') }))
    const both = bothSchedules(begun, { ...begun, prompt: 'Write it well.\n\nSend it.' }, theirs)!
    expect(both).toMatchObject({ name: 'Report', repeat: 'repeat', cron: '0 7 * * *', prompt: 'Write it well.\n\nSend it.', github: { on: true }, stored: { cron: '0 7 * * *' } })
  })
  test('one makes it run once, the other leaves the times alone', () => {
    const both = bothSchedules(begun, { ...begun, repeat: 'once', onceAt: '2027-03-01T10:00' }, scheduleDraftOf(task({ name: 'Daily report' })))!
    expect(both).toMatchObject({ name: 'Daily report', repeat: 'once', onceAt: '2027-03-01T10:00' })
  })
  test('two other times: a choice', () => {
    expect(bothSchedules(begun, { ...begun, cron: '0 8 * * *' }, scheduleDraftOf(task({ cron: '0 7 * * *' })))).toBeNull()
  })
})

test('the task as lines, for the difference', () => {
  expect(scheduleText(scheduleDraftOf(task()), ((key: string) => key) as never, () => 'Daily at 09:00')).toBe('projectSchedules.nameLabel: Report\nprojectSchedules.scheduleLabel: Daily at 09:00\n\nWrite it.\n\nSend it.\n')
})
