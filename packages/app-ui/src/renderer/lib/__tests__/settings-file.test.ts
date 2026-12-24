/**
 * A settings file opens where it can be edited: on the desktop in the person's own editor; in the browser in the
 * app's editor, because the platform's opener would download a copy (seen on 24 Dec 2026: "Edit Folder Modes" seemed to
 * do nothing). The Settings dialog closes there, or the file would open behind it.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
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

  it('is what every screen that writes such a file opens it with', () => {
    const renderer = join(import.meta.dir, '../..')
    const screens = [
      // The global ignore file is offered only where the person's own editor can open it
      ...readdirSync(join(renderer, 'pages/settings')).filter(file => file.endsWith('.tsx') && file !== 'AgentIgnoreSettings.tsx').map(file => `pages/settings/${file}`),
      'components/mcp/McpMarketplaceInstallDialog.tsx',
      'components/app-shell/input/NewCustomAgentDialog.tsx',
    ]
    // The opener is handed on to openSettingsFile, and never called by the screen itself
    const direct = screens.filter(file => /\b(\w*[oO]pen\w*(File|Editor|Externally|External))\?\.\(/.test(readFileSync(join(renderer, file), 'utf8')))
    expect(direct).toEqual([])
  })
})
