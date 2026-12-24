/** A switch whose change was refused must not stay where the person put it: a viewer's did (#1116). */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserSettingsState } from '../../../shared/types'
import { saveBrowserSettings } from '../useBrowserSettings'

const SAVED = { enabled: true, settings: { checkUiChanges: true, showActions: true } } as unknown as BrowserSettingsState

function screen(first: BrowserSettingsState) {
  let state: BrowserSettingsState | null = first
  const shown: Array<BrowserSettingsState | null> = []
  return { shown, show: (next: (prev: BrowserSettingsState | null) => BrowserSettingsState | null) => { state = next(state); shown.push(state) }, now: () => state }
}

describe('browser settings', () => {
  it('a refused change goes back to what is saved and is said', async () => {
    const page = screen(SAVED)
    const said: string[] = []
    const refuse = async (): Promise<never> => { throw new Error('You can only view this workspace') }
    await saveBrowserSettings({ get: async () => SAVED, set: refuse }, { enabled: false }, page.show, error => said.push((error as Error).message))
    expect(page.shown[0]).toMatchObject({ enabled: false })
    expect(page.now()).toEqual(SAVED)
    expect(said).toEqual(['You can only view this workspace'])
  })

  it('a saved change shows what was saved', async () => {
    const page = screen(SAVED)
    const next = { ...SAVED, enabled: false }
    await saveBrowserSettings({ get: async () => SAVED, set: async () => next }, { enabled: false }, page.show, () => { throw new Error('nothing failed') })
    expect(page.now()).toEqual(next)
  })
})

describe('workspace settings', () => {
  it('every switch looks whether its change was saved', () => {
    const page = readFileSync(join(import.meta.dir, '../../pages/settings/WorkspaceSettingsPage.tsx'), 'utf8')
    const calls = page.split('\n').filter(line => line.includes('await updateWorkspaceSetting('))
    expect(calls.length).toBeGreaterThan(3)
    expect(calls.filter(line => !/if \(|const saved =/.test(line))).toEqual([])
  })
})
