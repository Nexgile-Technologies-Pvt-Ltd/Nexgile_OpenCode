import { describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { PlatformApiError, type GraphicsCardKind, type Workspace } from '@nexgile/platform-client'
import { cardsText, idleOptions, needsRestart, settingsChanges, settingsOf, sizeOptions, updateProblem } from '../workspace-settings'

const words = en as Record<string, string>
const t = (key: string, values?: Record<string, string | number>) => `${key}${values ? ` ${JSON.stringify(values)}` : ''}`
const ws = { name: 'Release train', resourceClass: 'small', idleStopMinutes: 30, timeZone: 'Europe/Berlin', desiredState: 'running' } as Workspace
const before = settingsOf(ws)

describe('what a workspace may be set to', () => {
  test('every size with its processors and memory, and the disk only where one is made', () => {
    expect(sizeOptions(t, { disk: false }).map(option => option.value)).toEqual(['small', 'medium', 'large'])
    expect(sizeOptions(t, { disk: false })[1]!.label).toBe('cloud.workspace.size.choice {"size":"cloud.workspace.size.medium","count":2,"memory":4,"disk":20}')
    expect(sizeOptions(t, { disk: true })[2]!.label).toBe('cloud.workspace.size.choiceWithDisk {"size":"cloud.workspace.size.large","count":4,"memory":8,"disk":40}')
  })

  test('the size with a graphics card is offered where there is one, and says its kind and memory', () => {
    const text = (key: string, values: Record<string, string | number> = {}) => Object.entries(values).reduce((all, [name, value]) => all.replaceAll(`{{${name}}}`, String(value)), words[key] ?? words[`${key}_other`] ?? key)
    const withCard = (cards: GraphicsCardKind[], disk = false) => sizeOptions(text, { disk, cards }).at(-1)!
    const [large, small, unknown] = [{ name: 'NVIDIA A100', memoryMiB: 81_920 }, { name: 'NVIDIA T4', memoryMiB: 15_360 }, { name: 'AMD graphics card', memoryMiB: 0 }]
    expect(withCard([large], true)).toEqual({ value: 'gpu', label: 'With a graphics card: 4 CPUs, 12 GB of memory, 80 GB of disk, NVIDIA A100 (80 GB)' })
    expect(withCard([large, small]).label).toBe('With a graphics card: 4 CPUs, 12 GB of memory, NVIDIA A100 (80 GB) or NVIDIA T4 (15 GB)')
    expect(withCard([large, small, unknown]).label).toEndWith('up to 80 GB on the card')
    expect(withCard([unknown]).label).toEndWith('of memory, AMD graphics card')
    expect(cardsText(text, [unknown, { ...unknown, name: 'B' }, { ...unknown, name: 'C' }])).toBe('AMD graphics card or B')
    // a workspace that has the size keeps it in the list, also once its machine has no card any more
    expect(sizeOptions(text, { disk: false, has: 'gpu' }).at(-1)).toEqual({ value: 'gpu', label: 'With a graphics card: 4 CPUs, 12 GB of memory' })
    expect(sizeOptions(text, { disk: false, has: 'large' }).map((one) => one.value)).toEqual(['small', 'medium', 'large'])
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
