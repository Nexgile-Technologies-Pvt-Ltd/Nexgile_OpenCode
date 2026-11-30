/**
 * The Browser panel's channels on the desktop. The handlers live in server-core (RUN-14 step 2,
 * `@nexgile/server-core/handlers/rpc/browser-pane`) so the cloud runner can register the same ones; the
 * desktop adds its windows: the app window a `dock` came from and its zoom factor.
 */
import { registerBrowserPaneHandlers } from '@nexgile/server-core/handlers/rpc/browser-pane'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from './handler-deps'

export { HANDLED_CHANNELS } from '@nexgile/server-core/handlers/rpc/browser-pane'

export function registerBrowserHandlers(server: RpcServer, deps: HandlerDeps): void {
  const { browserPaneManager, platform } = deps
  if (!browserPaneManager) return

  registerBrowserPaneHandlers(server, browserPaneManager, {
    log: platform.logger,
    windows: {
      dockTarget: (ctx) => {
        const host = deps.windowManager?.getWindowByWebContentsId(ctx.webContentsId!)
        if (!host || host.isDestroyed()) return null
        return { window: host, zoom: host.webContents.getZoomFactor() || 1 }
      },
    },
  })
}
