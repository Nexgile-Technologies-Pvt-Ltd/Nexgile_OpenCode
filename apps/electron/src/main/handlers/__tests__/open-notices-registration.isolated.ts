/**
 * DSK-14 (#441): the `about:openNotices` handler as system.ts registers it, with Electron's app and shell
 * mocked (isolated: mock.module replaces 'electron' for the whole process). Whatever arguments the
 * renderer sends, shell.openPath gets exactly `<resourcesPath>/licenses`, and its error text comes back.
 */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'

const opened: string[] = []
let openResult = ''
const RESOURCES = join('/opt', 'Nexgile Code', 'resources')
const originalResourcesPath = process.resourcesPath
const originalE2E = process.env.NEXGILE_E2E

mock.module('electron', () => ({
  app: { isPackaged: true, getAppPath: () => join(RESOURCES, 'app'), getPath: () => '/tmp' },
  shell: { openPath: async (path: string) => { opened.push(path); return openResult } },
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
  async invokeClient() {},
  hasClientCapability() { return false },
  findClientsWithCapability() { return [] },
} as unknown as RpcServer

const deps = {
  sessionManager: {},
  windowManager: {},
  platform: { appRootPath: '', resourcesPath: RESOURCES, isPackaged: true, appVersion: '0.0.0-test', isDebugMode: false, logger: console },
} as unknown as HandlerDeps

describe('about:openNotices as registered', () => {
  beforeEach(() => {
    opened.length = 0
    openResult = ''
    Object.defineProperty(process, 'resourcesPath', { value: RESOURCES, configurable: true, writable: true })
    delete process.env.NEXGILE_E2E
  })

  afterAll(() => {
    Object.defineProperty(process, 'resourcesPath', { value: originalResourcesPath, configurable: true, writable: true })
    if (originalE2E === undefined) delete process.env.NEXGILE_E2E
    else process.env.NEXGILE_E2E = originalE2E
  })

  it('opens only <resourcesPath>/licenses, whatever the renderer sends', async () => {
    const { registerSystemGuiHandlers, GUI_HANDLED_CHANNELS } = await import('../system')
    registerSystemGuiHandlers(server, deps)
    expect(GUI_HANDLED_CHANNELS).toContain(RPC_CHANNELS.about.OPEN_NOTICES)
    const handler = handlers.get(RPC_CHANNELS.about.OPEN_NOTICES)!
    expect(handler).toBeDefined()
    const ctx = { clientId: 'renderer', webContentsId: 1 }
    expect(await handler(ctx, '../../../etc')).toBe('')
    expect(await handler(ctx, 'C:\\Windows')).toBe('')
    expect(await handler(ctx, { path: '/' }, '/root')).toBe('')
    expect(await handler(ctx)).toBe('')
    expect(opened).toEqual([0, 1, 2, 3].map(() => join(RESOURCES, 'licenses')))
  })

  it('returns shell.openPath\'s error text', async () => {
    openResult = 'Failed to open path'
    expect(await handlers.get(RPC_CHANNELS.about.OPEN_NOTICES)!({}, '/etc')).toBe('Failed to open path')
    expect(opened).toEqual([join(RESOURCES, 'licenses')])
  })
})
