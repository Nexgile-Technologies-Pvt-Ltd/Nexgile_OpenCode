import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from './handler-deps'
import { artifactWindowTarget } from '../../shared/artifact-window'

export const GUI_HANDLED_CHANNELS = [
  RPC_CHANNELS.window.OPEN_WORKSPACE,
  RPC_CHANNELS.window.OPEN_SESSION_IN_NEW_WINDOW,
  RPC_CHANNELS.window.OPEN_ARTIFACT_WINDOW,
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

  // Open in browser: a creation in its own browser-view window (or the one already showing it)
  server.handle(RPC_CHANNELS.window.OPEN_ARTIFACT_WINDOW, async (_ctx, workspaceId: unknown, artifactId: unknown, options?: { version?: unknown; name?: unknown }) => {
    if (!windowManager) return
    if (typeof workspaceId !== 'string' || !workspaceId) throw new Error('No workspace for the creation')
    const target = artifactWindowTarget(artifactId, options?.version)
    if (!target) throw new Error('Not a creation id')
    const name = typeof options?.name === 'string' ? options.name.slice(0, 200) : undefined
    windowManager.openArtifactWindow(workspaceId, target, name)
  })

  // From a creation's browser view: a chat or another page shows in an app window of the workspace
  server.handle(RPC_CHANNELS.window.SHOW_IN_MAIN_WINDOW, async (ctx, route: unknown) => {
    if (!windowManager || typeof route !== 'string' || !route || route.length > 2000) return
    windowManager.showInMainWindow(ctx.webContentsId!, route)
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
