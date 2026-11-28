/**
 * Handlers for choosing the user's own Chrome as the agent's browser (issue #75).
 */

import { shell } from 'electron'
import { RPC_CHANNELS, type AgentBrowserChoice } from '@nexgile/app-ui/shared/types'
import type { RpcServer } from '@nexgile/server-core/transport'
import { getChromeBrowserBridge } from '../chrome-extension/instance'
import type { HandlerDeps } from './handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.chromeBrowser.GET_STATUS,
  RPC_CHANNELS.chromeBrowser.SET_AGENT_BROWSER,
  RPC_CHANNELS.chromeBrowser.RESET_CODE,
  RPC_CHANNELS.chromeBrowser.SHOW_EXTENSION_FOLDER,
] as const

function bridge() {
  const instance = getChromeBrowserBridge()
  if (!instance) throw new Error('The Chrome connection is not available in this window')
  return instance
}

export function registerChromeBrowserHandlers(server: RpcServer, _deps: HandlerDeps): void {
  server.handle(RPC_CHANNELS.chromeBrowser.GET_STATUS, () => bridge().status())

  server.handle(RPC_CHANNELS.chromeBrowser.SET_AGENT_BROWSER, (_ctx, browser: AgentBrowserChoice) => {
    if (browser !== 'builtin' && browser !== 'chrome') throw new Error(`Unknown browser: ${String(browser)}`)
    return bridge().setAgentBrowser(browser)
  })

  server.handle(RPC_CHANNELS.chromeBrowser.RESET_CODE, () => bridge().resetConnectionCode())

  server.handle(RPC_CHANNELS.chromeBrowser.SHOW_EXTENSION_FOLDER, async () => {
    const dir = bridge().installExtensionFiles()
    const error = await shell.openPath(dir)
    if (error) throw new Error(error)
    return dir
  })
}
