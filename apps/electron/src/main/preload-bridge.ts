/**
 * Main-process side of the sandboxed preload (issue #9).
 *
 * The main window runs with `sandbox: true`, so its preload can no longer use
 * Node modules or Electron's `shell`. The few things the preload did with them
 * now run here, behind narrow IPC channels:
 *
 * - `__shell:*`: open a URL (through the same URL-safety check as links in the
 *   renderer, then the end-to-end tests' browser seam of `openUrl`), open a file,
 *   show a file in its folder. An address of another program and a file that is a
 *   program are asked about first (open-outside.ts).
 * - `__oauth:callback:*`: the local HTTP server that receives OAuth redirects.
 *
 * Only the app's own windows can call these: senders must be a window the
 * WindowManager created (the browser pane's web pages have no preload).
 */

import { BrowserWindow, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'crypto'
import { createCallbackServer, type CallbackServer, type CreateCallbackServerOptions } from '@nexgile/shared/auth/callback-server'
import { openInE2eBrowser } from '@nexgile/shared/utils/open-url'
import { openAddress, openFileOutside, type AskOutside } from './open-outside'

export const PRELOAD_BRIDGE_CHANNELS = {
  OPEN_EXTERNAL: '__shell:openExternal',
  OPEN_PATH: '__shell:openPath',
  SHOW_ITEM_IN_FOLDER: '__shell:showItemInFolder',
  CALLBACK_START: '__oauth:callback:start',
  CALLBACK_EXPECT: '__oauth:callback:expect',
  CALLBACK_WAIT: '__oauth:callback:wait',
  CALLBACK_CLOSE: '__oauth:callback:close',
} as const

export interface PreloadBridgeDeps {
  /** True when the IPC sender is one of the app's own renderer windows. */
  isTrustedSender(event: IpcMainInvokeEvent): boolean
  /** Defaults to Electron's shell; replaced in tests. */
  shell?: Pick<typeof shell, 'openExternal' | 'openPath' | 'showItemInFolder'>
  createCallbackServer?: (options?: CreateCallbackServerOptions) => Promise<CallbackServer>
  /**
   * The end-to-end tests' browser (DSK-06): true when it took the URL, which only an unpackaged app
   * with `NEXGILE_E2E=1` and `NEXGILE_E2E_BROWSER` does. Defaults to shared's `openInE2eBrowser`.
   */
  openInE2eBrowser?: (url: string) => Promise<boolean>
  /** Defaults to the system's own window; replaced in tests. */
  ask?: AskOutside
}

/** Callback servers started for a window, keyed by id; owned by the sender that started them. */
const callbackServers = new Map<string, { server: CallbackServer; ownerId: number }>()

export function registerPreloadBridge(deps: PreloadBridgeDeps): void {
  const sh = deps.shell ?? shell
  const e2eBrowser = deps.openInE2eBrowser ?? ((url: string) => openInE2eBrowser(url))
  const startServer = deps.createCallbackServer ?? createCallbackServer
  const from = (event: IpcMainInvokeEvent) => ({ window: BrowserWindow.fromWebContents(event.sender), ...(deps.ask && { ask: deps.ask }) })

  const guard = <A extends unknown[], R>(handler: (event: IpcMainInvokeEvent, ...args: A) => R) =>
    (event: IpcMainInvokeEvent, ...args: A): R => {
      if (!deps.isTrustedSender(event)) throw new Error('Not allowed from this window')
      return handler(event, ...args)
    }

  ipcMain.handle(PRELOAD_BRIDGE_CHANNELS.OPEN_EXTERNAL, guard(async (event, url: unknown) => {
    if (typeof url !== 'string') throw new Error('url must be a string')
    await openAddress(url, {
      ...from(event),
      // A sign-in's browser (the preload's OAuth flows) is the tests' script when its seam is on
      open: async (u) => {
        if (await e2eBrowser(u)) return
        await sh.openExternal(u)
      },
    })
  }))

  ipcMain.handle(PRELOAD_BRIDGE_CHANNELS.OPEN_PATH, guard(async (event, path: unknown) => {
    if (typeof path !== 'string') throw new Error('path must be a string')
    return await openFileOutside(path, { ...from(event), sh })
  }))

  ipcMain.handle(PRELOAD_BRIDGE_CHANNELS.SHOW_ITEM_IN_FOLDER, guard((_event, path: unknown) => {
    if (typeof path !== 'string') throw new Error('path must be a string')
    sh.showItemInFolder(path)
  }))

  ipcMain.handle(PRELOAD_BRIDGE_CHANNELS.CALLBACK_START, guard(async (event, options?: { port?: number; callbackPaths?: string[] }) => {
    const server = await startServer({
      appType: 'electron',
      port: typeof options?.port === 'number' ? options.port : undefined,
      callbackPaths: Array.isArray(options?.callbackPaths) ? options.callbackPaths.filter(p => typeof p === 'string') : undefined,
    })
    const id = randomUUID()
    const ownerId = event.sender.id
    callbackServers.set(id, { server, ownerId })
    // Close it if the window goes away mid sign-in
    event.sender.once('destroyed', () => closeCallbackServer(id))
    // Keep the promise from rejecting unobserved when nobody waits on it
    server.promise.catch(() => {})
    return { id, url: server.url }
  }))

  ipcMain.handle(PRELOAD_BRIDGE_CHANNELS.CALLBACK_EXPECT, guard((event, id: unknown, state: unknown) => {
    const entry = typeof id === 'string' ? callbackServers.get(id) : undefined
    if (!entry || entry.ownerId !== event.sender.id) throw new Error('Unknown callback server')
    if (typeof state !== 'string' || !state) throw new Error('state must be a string')
    entry.server.expectState(state)
  }))

  ipcMain.handle(PRELOAD_BRIDGE_CHANNELS.CALLBACK_WAIT, guard(async (event, id: unknown) => {
    const entry = typeof id === 'string' ? callbackServers.get(id) : undefined
    if (!entry || entry.ownerId !== event.sender.id) throw new Error('Unknown callback server')
    return await entry.server.promise
  }))

  ipcMain.handle(PRELOAD_BRIDGE_CHANNELS.CALLBACK_CLOSE, guard((event, id: unknown) => {
    const entry = typeof id === 'string' ? callbackServers.get(id) : undefined
    if (!entry || entry.ownerId !== event.sender.id) return
    closeCallbackServer(id as string)
  }))
}

function closeCallbackServer(id: string): void {
  const entry = callbackServers.get(id)
  if (!entry) return
  callbackServers.delete(id)
  try {
    void entry.server.close()
  } catch {
    // already closed
  }
}
