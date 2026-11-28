import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from './handler-deps'
import { artifactWindowTarget } from '@nexgile/app-ui/shared/artifact-window'

export const GUI_HANDLED_CHANNELS = [
  RPC_CHANNELS.window.OPEN_WORKSPACE,
  RPC_CHANNELS.window.OPEN_SESSION_IN_NEW_WINDOW,
  RPC_CHANNELS.window.OPEN_ARTIFACT_IN_BROWSER,
  RPC_CHANNELS.window.SHOW_IN_MAIN_WINDOW,
  RPC_CHANNELS.window.CLOSE,
  RPC_CHANNELS.window.CONFIRM_CLOSE,
  RPC_CHANNELS.window.CANCEL_CLOSE,
  RPC_CHANNELS.window.SET_TRAFFIC_LIGHTS,
] as const

export function registerWorkspaceGuiHandlers(server: RpcServer, deps: HandlerDeps): void {
  const windowManager = deps.windowManager

  // Open workspace in new window (or focus existing)
  server.handle(RPC_CHANNELS.window.OPEN_WORKSPACE, async (_ctx, workspaceId: string) => {
    if (!windowManager) return
    windowManager.focusOrCreateWindow(workspaceId)
  })

  // Open a session in a new window
  server.handle(RPC_CHANNELS.window.OPEN_SESSION_IN_NEW_WINDOW, async (_ctx, workspaceId: string, sessionId: string) => {
    if (!windowManager) return
    const deepLink = `nexgilecode://allSessions/session/${sessionId}`
    windowManager.createWindow({
      workspaceId,
      focused: true,
      initialDeepLink: deepLink,
    })
  })

  // Open in browser: the creation in the person's default browser (artifact-web-server.ts)
  server.handle(RPC_CHANNELS.window.OPEN_ARTIFACT_IN_BROWSER, async (_ctx, workspaceId: unknown, artifactId: unknown, options?: { version?: unknown }) => {
    if (typeof workspaceId !== 'string' || !workspaceId) throw new Error('No workspace for the creation')
    const target = artifactWindowTarget(artifactId, options?.version)
    if (!target) throw new Error('Not a creation id')
    const { openArtifactInDefaultBrowser } = await import('../artifact-web-server')
    await openArtifactInDefaultBrowser(workspaceId, target)
  })

  // From a creation open in the browser: a chat or another page shows in an app window of the workspace
  // (the browser's own server answers this for the tab; an app window asking shows it the same way)
  server.handle(RPC_CHANNELS.window.SHOW_IN_MAIN_WINDOW, async (ctx, route: unknown) => {
    if (!windowManager || !ctx.workspaceId || typeof route !== 'string' || !route || route.length > 2000) return
    windowManager.showRouteInWorkspace(ctx.workspaceId, route)
  })

  // Close the calling window (triggers close event which may be intercepted)
  server.handle(RPC_CHANNELS.window.CLOSE, (ctx) => {
    if (!windowManager) return
    windowManager.closeWindow(ctx.webContentsId!)
  })

  // Confirm close - force close the window (bypasses interception).
  server.handle(RPC_CHANNELS.window.CONFIRM_CLOSE, (ctx) => {
    if (!windowManager) return
    windowManager.forceCloseWindow(ctx.webContentsId!)
  })

  // Cancel close - renderer handled the request (closed a modal/panel).
  server.handle(RPC_CHANNELS.window.CANCEL_CLOSE, (ctx) => {
    if (!windowManager) return
    windowManager.cancelPendingClose(ctx.webContentsId!)
  })

  // Show/hide macOS traffic light buttons (for fullscreen overlays)
  server.handle(RPC_CHANNELS.window.SET_TRAFFIC_LIGHTS, (ctx, visible: boolean) => {
    if (!windowManager) return
    windowManager.setTrafficLightsVisible(ctx.webContentsId!, visible)
  })
}
