import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type Workspace } from '@nexgile/platform-client'
import { idleOptions, needsRestart, settingsChanges, settingsOf, sizeOptions, updateProblem } from '../workspace-settings'

const t = (key: string, values?: Record<string, string | number>) => `${key}${values ? ` ${JSON.stringify(values)}` : ''}`
const ws = { name: 'Release train', resourceClass: 'small', idleStopMinutes: 30, timeZone: 'Europe/Berlin', desiredState: 'running' } as Workspace
const before = settingsOf(ws)

describe('what a workspace may be set to', () => {
  test('every size with its processors and memory, and the disk only where one is made', () => {
    expect(sizeOptions(t, { disk: false }).map(option => option.value)).toEqual(['small', 'medium', 'large'])
    expect(sizeOptions(t, { disk: false })[1]!.label).toBe('cloud.workspace.size.choice {"size":"cloud.workspace.size.medium","count":2,"memory":4,"disk":20}')
    expect(sizeOptions(t, { disk: true })[2]!.label).toBe('cloud.workspace.size.choiceWithDisk {"size":"cloud.workspace.size.large","count":4,"memory":8,"disk":40}')
  })

  test('idle times within the allowed ones, with the one the workspace has', () => {
    expect(idleOptions(t, 30).map(option => option.value)).toEqual([5, 15, 30, 60, 120, 240])
    expect(idleOptions(t, 45).map(option => option.value)).toEqual([5, 15, 30, 45, 60, 120, 240])
    expect(idleOptions(t, 30)[3]!.label).toBe('cloud.workspace.settings.hours {"count":1}')
  })
})

describe('saving', () => {
  test('sends only what changed, and nothing when nothing did', () => {
    expect(settingsChanges(before, before)).toBeNull()
    expect(settingsChanges(before, { ...before, name: '  Release train ' })).toBeNull()
    expect(settingsChanges(before, { ...before, name: ' Trains ', size: 'large' })).toEqual({ name: 'Trains', resourceClass: 'large' })
    expect(settingsChanges(before, { ...before, idleStopMinutes: 60, timeZone: 'UTC' })).toEqual({ idleStopMinutes: 60, timeZone: 'UTC' })
  })

  test('a size or time zone waits for the next start of a workspace that runs', () => {
    expect(needsRestart(ws, before, { ...before, size: 'medium' })).toBe(true)
    expect(needsRestart(ws, before, { ...before, timeZone: 'UTC' })).toBe(true)
    expect(needsRestart(ws, before, { ...before, name: 'x', idleStopMinutes: 5 })).toBe(false)
    expect(needsRestart({ desiredState: 'stopped' }, before, { ...before, size: 'medium' })).toBe(false)
  })

  test('a size the plan does not include and a deleted workspace have their words', () => {
    const refused = (status: number, code: string, details: Record<string, unknown>) =>
      new PlatformApiError({ status, code: code as never, message: 'x', requestId: 'req_1', details })
    expect(updateProblem(refused(402, 'quota_exceeded', { limitKey: 'runner.resource_classes', limit: ['small'] }))).toEqual({ key: 'cloud.agents.quota.size', usageLink: true })
    expect(updateProblem(refused(404, 'not_found', {})).gone).toBe(true)
  })
})
