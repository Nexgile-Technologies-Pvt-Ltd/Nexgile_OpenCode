import { describe, expect, it } from 'bun:test'
import {
  countProjectAutomations,
  pauseProjectSchedules,
  removeProjectAutomations,
  restoreProjectSchedules,
  type RawAutomationsConfig,
} from './project-archive.ts'

const config = (): RawAutomationsConfig => ({
  version: 2,
  automations: {
    SchedulerTick: [
      { id: 'a', cron: '0 9 * * *', projectId: 'p1', actions: [] },
      { id: 'b', cron: '0 9 * * *', projectId: 'p1', enabled: false, actions: [] },
      { id: 'c', cron: '0 9 * * *', projectId: 'p2', actions: [] },
      { id: 'd', cron: '0 9 * * *', actions: [] },
    ],
    LabelAdd: [{ id: 'e', projectId: 'p1', actions: [] }],
  },
})
const ticks = (c: RawAutomationsConfig) => (c.automations!.SchedulerTick as Array<Record<string, unknown>>)

describe('project schedules on archive (PRJ-04)', () => {
  it('pauses only the project\'s scheduled tasks and records their previous state', () => {
    const c = config()
    expect(pauseProjectSchedules(c, 'p1')).toEqual({ a: true, b: false })
    expect(ticks(c).map(m => m.enabled)).toEqual([false, false, undefined, undefined])
  })

  it('restores the previous on/off state', () => {
    const c = config()
    const states = pauseProjectSchedules(c, 'p1')
    expect(restoreProjectSchedules(c, 'p1', states)).toBe(1)
    expect('enabled' in ticks(c)[0]!).toBe(false)
    expect(ticks(c)[1]!.enabled).toBe(false)
  })

  it('leaves tasks with no saved state alone', () => {
    const c = config()
    ticks(c)[0]!.enabled = false
    expect(restoreProjectSchedules(c, 'p1', { b: true })).toBe(1)
    expect(ticks(c)[0]!.enabled).toBe(false)
    expect('enabled' in ticks(c)[1]!).toBe(false)
    expect(restoreProjectSchedules(c, 'p1', undefined)).toBe(0)
  })

  it('handles a config without schedules', () => {
    expect(pauseProjectSchedules({}, 'p1')).toEqual({})
    expect(pauseProjectSchedules({ automations: { SchedulerTick: 'bad' as unknown as [] } }, 'p1')).toEqual({})
  })
})

describe('project automations on delete (PRJ-04)', () => {
  it('counts and removes every automation of the project, dropping emptied events', () => {
    const c = config()
    expect(countProjectAutomations(c, 'p1')).toBe(3)
    expect(removeProjectAutomations(c, 'p1')).toBe(3)
    expect(ticks(c).map(m => m.id)).toEqual(['c', 'd'])
    expect(c.automations!.LabelAdd).toBeUndefined()
    expect(removeProjectAutomations(c, 'p1')).toBe(0)
  })
})
