/**
 * PRJ-06: Edit in place, Once tasks, numbered duplicate names.
 */
import { describe, expect, it } from 'bun:test'
import {
  applyScheduleEdit,
  buildProjectScheduleMatcher,
  cronForRunAt,
  disableDueOnceSchedules,
  isRunAtMinute,
  uniqueScheduleName,
  validateProjectScheduleInput,
} from './project-schedules.ts'
import { AutomationMatcherSchema } from './schemas.ts'
import { matcherMatchesWithContext } from './utils.ts'
import type { AutomationMatcher } from './types.ts'
import { AutomationSystem } from './automation-system.ts'
import { AUTOMATIONS_CONFIG_FILE } from './constants.ts'
import { summarizeSchedules } from './schedule-summary.ts'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const NOW = Date.parse('2026-11-10T12:00:00.000Z')

describe('uniqueScheduleName', () => {
  it('numbers a name another task already has', () => {
    expect(uniqueScheduleName('Nightly test run', [])).toBe('Nightly test run')
    expect(uniqueScheduleName('Nightly test run', ['Nightly test run'])).toBe('Nightly test run (2)')
    expect(uniqueScheduleName('nightly test run ', ['Nightly test run', 'Nightly test run (2)'])).toBe('nightly test run (3)')
  })
})

describe('Once tasks', () => {
  it('builds a Once entry: its time, a cron for that minute, and the schema keeps runAt', () => {
    const matcher = buildProjectScheduleMatcher(
      { projectId: 'p', name: 'Release note', prompt: 'Write it', cron: '', timezone: 'UTC', runAt: '2026-12-25T09:30:00.000Z' },
      'id1',
      NOW,
    )
    expect(matcher).toMatchObject({ cron: '30 9 25 12 *', runAt: '2026-12-25T09:30:00.000Z', timezone: 'UTC' })
    const parsed = AutomationMatcherSchema.safeParse(matcher)
    expect(parsed.success).toBe(true)
    expect(parsed.success && parsed.data.runAt).toBe('2026-12-25T09:30:00.000Z')
  })

  it('derives the cron in the task\'s time zone', () => {
    expect(cronForRunAt('2026-12-25T09:30:00.000Z', 'America/New_York')).toBe('30 4 25 12 *')
  })

  it('refuses a time that has passed, and a bad one', () => {
    expect(() => validateProjectScheduleInput({ projectId: 'p', prompt: 'x', cron: '', runAt: '2026-11-10T11:59:00.000Z' }, NOW)).toThrow('future')
    expect(() => validateProjectScheduleInput({ projectId: 'p', prompt: 'x', cron: '', runAt: 'tomorrow' }, NOW)).toThrow('Invalid date')
  })

  it('runs only in its minute, whatever the year in the cron would allow', () => {
    const matcher = buildProjectScheduleMatcher({ projectId: 'p', prompt: 'x', cron: '', timezone: 'UTC', runAt: '2026-11-10T12:05:00.000Z' }, 'id1', NOW) as AutomationMatcher
    const matches = (at: string) => {
      const realNow = Date.now
      Date.now = () => Date.parse(at)
      try {
        return matcherMatchesWithContext(matcher, 'SchedulerTick', { matchValue: '', payload: {} })
      } finally {
        Date.now = realNow
      }
    }
    expect(isRunAtMinute(matcher.runAt!, Date.parse('2026-11-10T12:05:00.300Z'))).toBe(true)
    expect(matches('2026-11-10T12:05:00.300Z')).toBe(true)
    expect(matches('2026-11-10T12:04:00.300Z')).toBe(false)
    expect(matches('2027-11-10T12:05:00.300Z')).toBe(false)
  })

  it('turns itself off once its time has come, and only then', () => {
    const config = {
      automations: {
        SchedulerTick: [
          { id: 'due', runAt: '2026-11-10T12:00:00.000Z', cron: '0 12 10 11 *', actions: [] },
          { id: 'missed', runAt: '2026-11-09T08:00:00.000Z', cron: '0 8 9 11 *', actions: [] },
          { id: 'later', runAt: '2026-11-10T12:01:00.000Z', cron: '1 12 10 11 *', actions: [] },
          { id: 'repeating', cron: '0 12 * * *', actions: [] },
          { id: 'off', runAt: '2026-11-09T08:00:00.000Z', enabled: false, actions: [] },
        ],
      },
    }
    expect(disableDueOnceSchedules(config, NOW + 400)).toEqual(['due', 'missed'])
    const byId = Object.fromEntries(config.automations.SchedulerTick.map(m => [m.id, m]))
    expect(byId.due!.enabled).toBe(false)
    expect(byId.missed!.enabled).toBe(false)
    expect(byId.later!.enabled).toBeUndefined()
    expect(byId.repeating!.enabled).toBeUndefined()
  })
})

describe('applyScheduleEdit', () => {
  const existing = {
    id: 'abc123',
    name: 'Daily triage',
    cron: '0 9 * * 1-5',
    timezone: 'Europe/Berlin',
    projectId: 'proj_1',
    labels: ['triage'],
    permissionMode: 'safe',
    enabled: false,
    actions: [{ type: 'prompt', prompt: 'Old prompt', model: 'claude-x' }],
  }

  it('changes the prompt and schedule in place and keeps everything else', () => {
    const next = applyScheduleEdit(existing, { projectId: 'proj_1', name: 'Daily triage', prompt: ' New prompt ', cron: '30 8 * * *', timezone: 'Europe/Berlin' }, NOW)
    expect(next).toEqual({ ...existing, cron: '30 8 * * *', actions: [{ type: 'prompt', prompt: 'New prompt', model: 'claude-x' }] })
  })

  it('turns a repeating task into a Once task (and back on), and a Once task back into a repeating one', () => {
    const once = applyScheduleEdit(existing, { projectId: 'proj_1', prompt: 'x', cron: '', timezone: 'UTC', runAt: '2026-11-11T09:00:00.000Z' }, NOW)
    expect(once).toMatchObject({ runAt: '2026-11-11T09:00:00.000Z', cron: '0 9 11 11 *' })
    expect(once.enabled).toBeUndefined()
    expect(once.name).toBeUndefined()
    const repeating = applyScheduleEdit(once, { projectId: 'proj_1', prompt: 'x', cron: '0 9 * * *', timezone: 'UTC' }, NOW)
    expect(repeating.runAt).toBeUndefined()
    expect(repeating.cron).toBe('0 9 * * *')
  })

  it('refuses an invalid edit', () => {
    expect(() => applyScheduleEdit(existing, { projectId: 'proj_1', prompt: '', cron: '0 9 * * *' }, NOW)).toThrow()
  })
})

describe('applyScheduleEdit outside a project (/schedule tasks)', () => {
  it('edits a workspace task without giving it a project', () => {
    const next = applyScheduleEdit({ id: 'w1', cron: '0 9 * * *', actions: [{ type: 'prompt', prompt: 'a' }] }, { prompt: 'b', cron: '0 10 * * *' }, NOW)
    expect(next).toEqual({ id: 'w1', cron: '0 10 * * *', actions: [{ type: 'prompt', prompt: 'b' }] })
  })
})

describe('AutomationSystem and Once tasks', () => {
  it('turns a Once task off in memory and in automations.json after its minute', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'once-'))
    try {
      const file = join(dir, AUTOMATIONS_CONFIG_FILE)
      writeFileSync(file, JSON.stringify({
        version: 2,
        automations: {
          SchedulerTick: [
            { id: 'once1', cron: '0 12 10 11 *', runAt: '2026-11-10T12:00:00.000Z', actions: [{ type: 'prompt', prompt: 'x' }] },
            { id: 'daily', cron: '0 12 * * *', actions: [{ type: 'prompt', prompt: 'y' }] },
          ],
        },
      }))
      const system = new AutomationSystem({ workspaceRootPath: dir, workspaceId: 'ws' })
      expect(system.retireDueOnceTasks(NOW - 60_000)).toEqual([])
      expect(system.retireDueOnceTasks(NOW + 1_000)).toEqual(['once1'])
      const onDisk = JSON.parse(readFileSync(file, 'utf-8'))
      expect(onDisk.automations.SchedulerTick[0].enabled).toBe(false)
      expect(onDisk.automations.SchedulerTick[1].enabled).toBeUndefined()
      expect(system.getMatchersForEvent('SchedulerTick').find(m => m.id === 'once1')?.enabled).toBe(false)
      await system.dispose()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('the tray summary counts a future Once task at its own time and skips a past one', () => {
    const summary = summarizeSchedules([{ automations: { SchedulerTick: [
      { cron: '0 9 25 12 *', runAt: '2026-12-25T09:00:00.000Z', actions: [] },
      { cron: '0 8 9 11 *', runAt: '2026-11-09T08:00:00.000Z', actions: [] },
    ] } } as never], new Date(NOW))
    expect(summary).toEqual({ scheduledCount: 1, nextRunAt: Date.parse('2026-12-25T09:00:00.000Z') })
  })
})

describe('THR-20: each run continues one thread, and a GitHub event trigger', () => {
  const trigger = { event: 'pr_opened' as const, filters: [{ field: 'base' as const, op: 'equals' as const, value: 'main' }], requireWriteAccess: true }
  const NOW = Date.parse('2026-11-11T09:00:00Z')

  it('keeps how each run goes and the trigger, counting its events from the save', () => {
    const matcher = buildProjectScheduleMatcher({ projectId: 'p1', name: 'PR review', prompt: 'Review it.', cron: '0 9 * * 1-5', runMode: 'inside_thread', githubTrigger: trigger }, 'abc123', NOW)
    expect(matcher).toMatchObject({ runMode: 'inside_thread', githubTrigger: trigger, githubTriggerSince: new Date(NOW).toISOString() })
    expect(AutomationMatcherSchema.safeParse(matcher).success).toBe(true)
    const plain = buildProjectScheduleMatcher({ projectId: 'p1', prompt: 'x', cron: '0 9 * * *', runMode: 'new_thread' }, 'def456', NOW)
    expect(plain.runMode).toBeUndefined()
    expect(plain.githubTrigger).toBeUndefined()
    expect(() => buildProjectScheduleMatcher({ projectId: 'p1', prompt: 'x', cron: '0 9 * * *', githubTrigger: { ...trigger, filters: [{ field: 'tag', op: 'equals', value: 'v1' }] } }, 'x', NOW)).toThrow('has no tag')
  })

  it('an edit keeps when a filter change counts from, starts again on another event, and null removes it', () => {
    const existing = buildProjectScheduleMatcher({ projectId: 'p1', prompt: 'x', cron: '0 9 * * *', githubTrigger: trigger }, 'abc123', NOW) as unknown as Record<string, unknown>
    const later = NOW + 60_000
    const filtered = applyScheduleEdit(existing, { prompt: 'x', cron: '0 9 * * *', githubTrigger: { ...trigger, filters: [] } }, later)
    expect(filtered.githubTriggerSince).toBe(existing.githubTriggerSince)
    const moved = applyScheduleEdit(existing, { prompt: 'x', cron: '0 9 * * *', githubTrigger: { ...trigger, event: 'push', filters: [] } }, later)
    expect(moved.githubTriggerSince).toBe(new Date(later).toISOString())
    const kept = applyScheduleEdit(existing, { prompt: 'y', cron: '0 9 * * *' }, later)
    expect(kept.githubTrigger).toEqual(trigger)
    const removed = applyScheduleEdit({ ...existing, runMode: 'inside_thread' }, { prompt: 'x', cron: '0 9 * * *', githubTrigger: null, runMode: 'new_thread' }, later)
    expect(removed.githubTrigger).toBeUndefined()
    expect(removed.githubTriggerSince).toBeUndefined()
    expect(removed.runMode).toBeUndefined()
  })
})

describe('AUT-2: a task without times of its own', () => {
  const input = { projectId: 'p', name: 'Look at the alarm', prompt: 'Look at {{event.title}}', cron: '', noTimes: true }
  const withTimes = (more: Partial<AutomationMatcher> = {}): Record<string, unknown> => ({ ...buildProjectScheduleMatcher({ ...input, noTimes: false, cron: '0 9 * * 1' }, 'id1', NOW), ...more })

  it('has no cron, so no minute starts it, and nothing waits for its next run', () => {
    const matcher = buildProjectScheduleMatcher(input, 'id1', NOW)
    expect(matcher).toEqual({ id: 'id1', name: 'Look at the alarm', projectId: 'p', actions: [{ type: 'prompt', prompt: 'Look at {{event.title}}' }] })
    expect(AutomationMatcherSchema.safeParse(matcher).success).toBe(true)
    expect(matcherMatchesWithContext(matcher as AutomationMatcher, 'SchedulerTick', { matchValue: '', payload: {} })).toBe(false)
    expect(summarizeSchedules([{ automations: { SchedulerTick: [matcher] } }] as never, new Date(NOW))).toEqual({ scheduledCount: 0, nextRunAt: null })
  })

  it('is asked for in words: an empty schedule alone is still a mistake, and so are both', () => {
    expect(() => validateProjectScheduleInput({ ...input, noTimes: undefined })).toThrow('5-field cron')
    expect(() => validateProjectScheduleInput({ ...input, cron: '0 9 * * 1' })).toThrow('has no schedule')
    expect(() => validateProjectScheduleInput({ ...input, runAt: '2026-12-25T09:30:00.000Z' })).toThrow('has no schedule')
    expect(() => validateProjectScheduleInput({ ...input, noTimes: 'yes' as never })).toThrow('times of its own')
    expect(() => validateProjectScheduleInput({ ...input, prompt: ' ' })).toThrow('Describe')
  })

  it('an edit takes the times away and gives them back, and leaves the rest', () => {
    const github = { githubTrigger: { event: 'pull_request.opened', filters: [] } as never, githubTriggerSince: '2026-11-01T00:00:00.000Z' }
    const without = applyScheduleEdit(withTimes({ ...github, enabled: false, labels: ['a'] }), input, NOW)
    expect(without).not.toHaveProperty('cron')
    // somebody had switched it off: it stays off
    expect(without).toMatchObject({ enabled: false, labels: ['a'], ...github })
    expect(applyScheduleEdit(without, { ...input, noTimes: false, cron: '0 8 * * 1' }, NOW)).toMatchObject({ cron: '0 8 * * 1', enabled: false })
  })

  it('a task whose one time has come goes on without one', () => {
    const once = (runAt: string) => withTimes({ cron: '30 9 1 11 *', runAt, enabled: false })
    const over = applyScheduleEdit(once('2026-11-01T09:30:00.000Z'), input, NOW)
    expect(['cron', 'runAt', 'enabled'].filter(name => name in over)).toEqual([])
    expect(applyScheduleEdit(once('2026-12-01T09:30:00.000Z'), input, NOW)).toMatchObject({ enabled: false })
  })
})
