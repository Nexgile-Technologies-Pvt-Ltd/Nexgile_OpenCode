/**
 * DSK-17 (#477): the "Choose your VS Code User folder" dialog names a starting folder. Since Electron 43 a dialog
 * without `defaultPath` opens in Downloads, and on Linux `showHiddenFiles` is ignored while the folder is in the
 * hidden ~/.config. Isolated: mock.module replaces 'electron' for the whole process.
 */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import * as os from 'node:os'
import { join } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'

const dialogs: Electron.OpenDialogOptions[] = []

mock.module('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/tmp', getPath: () => '/tmp' },
  dialog: {
    showOpenDialog: async (...args: unknown[]) => {
      dialogs.push(args[args.length - 1] as Electron.OpenDialogOptions)
      return { canceled: true, filePaths: [] }
    },
  },
  ipcMain: { handle: () => {}, on: () => {} },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null, getFocusedWindow: () => null },
  webContents: { fromId: () => null },
  nativeTheme: { shouldUseDarkColors: false },
}))

type Handler = (ctx: unknown, ...args: unknown[]) => Promise<unknown>
const handlers = new Map<string, Handler>()
const server = {
  handle(channel: string, handler: Handler) { handlers.set(channel, handler) },
  push() {},
} as unknown as RpcServer

const saved = { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, APPDATA: process.env.APPDATA, VSCODE_PORTABLE: process.env.VSCODE_PORTABLE }
const home = mkdtempSync(join(os.tmpdir(), 'vscode-choose-folder-'))
// Bun reads the home folder once, so $HOME set here would not reach the handler
mock.module('node:os', () => ({ ...os, homedir: () => home }))

/** The folder VS Code keeps `<Product>/User` in on this machine's OS, under the fake home. */
function appData(): string {
  if (process.platform === 'darwin') return join(home, 'Library', 'Application Support')
  if (process.platform === 'win32') return join(home, 'AppData', 'Roaming')
  return join(home, '.config')
}

async function chooseFolder(): Promise<Electron.OpenDialogOptions> {
  if (!handlers.size) {
    const { registerEditorSettingsHandlers } = await import('../editor-settings')
    registerEditorSettingsHandlers(server, {} as HandlerDeps)
  }
  dialogs.length = 0
  expect(await handlers.get(RPC_CHANNELS.vscodeImport.CHOOSE_FOLDER)!({})).toBeNull()
  expect(dialogs).toHaveLength(1)
  return dialogs[0]!
}

describe('vscodeImport:chooseFolder (DSK-17)', () => {
  beforeEach(() => {
    rmSync(home, { recursive: true, force: true })
    mkdirSync(home, { recursive: true })
    for (const key of ['XDG_CONFIG_HOME', 'APPDATA', 'VSCODE_PORTABLE'] as const) delete process.env[key]
  })

  afterAll(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    rmSync(home, { recursive: true, force: true })
  })

  it('starts in the app-data folder when no VS Code is installed', async () => {
    const options = await chooseFolder()
    expect(options.defaultPath).toBe(appData())
    expect(options.properties).toEqual(['openDirectory', 'showHiddenFiles'])
  })

  it('starts in the User folder of the first VS Code that is installed', async () => {
    mkdirSync(join(appData(), 'VSCodium', 'User'), { recursive: true })
    expect((await chooseFolder()).defaultPath).toBe(join(appData(), 'VSCodium', 'User'))
    mkdirSync(join(appData(), 'Code', 'User'), { recursive: true })
    expect((await chooseFolder()).defaultPath).toBe(join(appData(), 'Code', 'User'))
  })
})
