/**
 * Cookie import handlers (issue #74): list the browser profiles on this computer and import one
 * profile's cookies into the built-in browser.
 */

import { homedir } from 'os'
import { session } from 'electron'
import { RPC_CHANNELS, type CookieImportRequest } from '@nexgile/app-ui/shared/types'
import type { RpcServer } from '@nexgile/server-core/transport'
import { BROWSER_PANE_SESSION_PARTITION } from '../browser-pane-manager/constants'
import { listCookieSources, currentCookieSourceEnv, importCookiesIntoSession } from '../browser-cookie-import'
import type { HandlerDeps } from './handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.browserCookies.LIST_SOURCES,
  RPC_CHANNELS.browserCookies.IMPORT,
] as const

export function registerBrowserCookieHandlers(server: RpcServer, deps: HandlerDeps): void {
  server.handle(RPC_CHANNELS.browserCookies.LIST_SOURCES, () => {
    return listCookieSources(currentCookieSourceEnv(homedir()))
  })

  server.handle(RPC_CHANNELS.browserCookies.IMPORT, async (_ctx, request: CookieImportRequest) => {
    const result = await importCookiesIntoSession(request, session.fromPartition(BROWSER_PANE_SESSION_PARTITION))
    deps.platform.logger.info(
      `[cookie-import] ${request.sourceId}: imported ${result.imported}, failed ${result.failed}, skipped ${JSON.stringify(result.skipped)}${result.error ? `, error ${result.error}` : ''}`,
    )
    return result
  })
}
