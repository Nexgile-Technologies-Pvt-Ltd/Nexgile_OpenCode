/**
 * A settings file opens where it can be edited: on the desktop in the person's own editor; in the browser in the
 * app's editor, because the platform's opener would download a copy (seen on 24 Dec 2026: "Edit Folder Modes" seemed to
 * do nothing). The Settings dialog closes there, or the file would open behind it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { WORKBENCH_UPDATE_EVENT } from '@/atoms/workbench'
import { createInitialWorkbenchState, type WorkbenchState } from '@/components/workbench/workbench-state'
import { installAppHost, resetAppHostForTests } from '../../host'
import { createTestHost } from '../../host/test'
import { openSettingsFile } from '../settings-file'

const FILE = '/work/app/.nexgilemodes'
const realWindow = (globalThis as { window?: unknown }).window
let settingsClosed = 0
let editor: WorkbenchState = createInitialWorkbenchState()

beforeEach(() => {
  settingsClosed = 0
  editor = createInitialWorkbenchState()
  const target = new EventTarget()
  target.addEventListener('craft:close-settings', () => { settingsClosed++ })
  target.addEventListener(WORKBENCH_UPDATE_EVENT, event => {
    editor = (event as CustomEvent<(state: WorkbenchState) => WorkbenchState>).detail(editor)
  })
  ;(globalThis as { window?: unknown }).window = target
})

afterEach(() => {
  ;(globalThis as { window?: unknown }).window = realWindow
  resetAppHostForTests()
})

const editorHas = (path: string) => JSON.stringify(editor).includes(path)

describe('openSettingsFile', () => {
  it('in the browser opens the file in the app\'s editor and downloads nothing', () => {
    installAppHost(createTestHost({ capabilities: { localFolders: false } }))
    const opened: string[] = []
    openSettingsFile(FILE, path => { opened.push(path) })
    expect(opened).toEqual([])
    expect(editorHas(FILE)).toBe(true)
    expect(settingsClosed).toBe(1)
  })

  it('on the desktop opens the person\'s own editor, and Settings stays', () => {
    installAppHost(createTestHost({ capabilities: { localFolders: true } }))
    const opened: string[] = []
    openSettingsFile(FILE, path => { opened.push(path) })
    expect(opened).toEqual([FILE])
    expect(editorHas(FILE)).toBe(false)
    expect(settingsClosed).toBe(0)
  })
})
