/**
 * The desktop's BrowserCDP: the shared core (`@nexgile/server-core/browser`, RUN-06) on Electron's
 * `webContents.debugger`, logging to the main log. Imports of `./browser-cdp` stay as they were.
 */

import type { WebContents } from 'electron'
import { BrowserCDP as CoreBrowserCDP, type CdpTarget } from '@nexgile/server-core/browser'
import { mainLog } from './logger'

export * from '@nexgile/server-core/browser'

/** A {@link CdpTarget} on a WebContents (or anything shaped like one, such as `ExtensionTabContents`). */
export function electronCdpTarget(webContents: WebContents): CdpTarget {
  return {
    attach: () => webContents.debugger.attach('1.3'),
    detach: () => webContents.debugger.detach(),
    send: (method, params) => webContents.debugger.sendCommand(method, params),
    onEvent: (listener) => {
      const onMessage = (_event: unknown, method: string, params: any) => listener(method, params)
      webContents.debugger.on('message', onMessage)
      return () => webContents.debugger.removeListener('message', onMessage)
    },
    onDetach: (listener) => {
      webContents.debugger.on('detach', listener)
      return () => webContents.debugger.removeListener('detach', listener)
    },
    isDestroyed: () => webContents.isDestroyed(),
    url: () => webContents.getURL(),
    title: () => webContents.getTitle(),
    sendInputEvent: (event) => webContents.sendInputEvent(event as Parameters<WebContents['sendInputEvent']>[0]),
  }
}

export class BrowserCDP extends CoreBrowserCDP {
  constructor(webContents: WebContents) {
    super(electronCdpTarget(webContents), { log: mainLog })
  }
}
