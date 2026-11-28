import { RPC_CHANNELS, type BrowserPaneCreateOptions, type BrowserEmptyStateLaunchPayload } from '@nexgile/app-ui/shared/types'
import type { BrowserScreenshotOptions, DockRect } from '../browser-pane-manager'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { BrowserPageCardAnswer, BrowserTakeoverPanelAction } from '@nexgile/shared/protocol'
import type { HandlerDeps } from './handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.browserPane.CREATE,
  RPC_CHANNELS.browserPane.DESTROY,
  RPC_CHANNELS.browserPane.CLOSE_SESSION,
  RPC_CHANNELS.browserPane.TAKEOVER,
  RPC_CHANNELS.browserPane.ANSWER_PAGE_CARD,
  RPC_CHANNELS.browserPane.SIGN_IN,
  RPC_CHANNELS.browserPane.DIAGNOSTICS,
  RPC_CHANNELS.browserPane.CLEAR_DIAGNOSTICS,
  RPC_CHANNELS.browserPane.STEPS,
  RPC_CHANNELS.browserPane.OPEN_STEP_ARTIFACT,
  RPC_CHANNELS.browserPane.RECORD,
  RPC_CHANNELS.browserPane.PICK_ELEMENT,
  RPC_CHANNELS.browserPane.CANCEL_PICK,
  RPC_CHANNELS.browserPane.ELEMENT_AT,
  RPC_CHANNELS.browserPane.CAPTURE_FOR_ANNOTATE,
  RPC_CHANNELS.browserPane.LIST,
  RPC_CHANNELS.browserPane.NAVIGATE,
  RPC_CHANNELS.browserPane.GO_BACK,
  RPC_CHANNELS.browserPane.GO_FORWARD,
  RPC_CHANNELS.browserPane.RELOAD,
  RPC_CHANNELS.browserPane.STOP,
  RPC_CHANNELS.browserPane.FOCUS,
  RPC_CHANNELS.browserPane.DOCK,
  RPC_CHANNELS.browserPane.UNDOCK,
  RPC_CHANNELS.browserPane.LAUNCH,
  RPC_CHANNELS.browserPane.SNAPSHOT,
  RPC_CHANNELS.browserPane.CLICK,
  RPC_CHANNELS.browserPane.FILL,
  RPC_CHANNELS.browserPane.SELECT,
  RPC_CHANNELS.browserPane.SCREENSHOT,
  RPC_CHANNELS.browserPane.EVALUATE,
  RPC_CHANNELS.browserPane.SCROLL,
] as const

export function registerBrowserHandlers(server: RpcServer, deps: HandlerDeps): void {
  const { browserPaneManager, platform } = deps
  if (!browserPaneManager) return

  server.handle(RPC_CHANNELS.browserPane.CREATE, (ctx, input?: string | BrowserPaneCreateOptions) => {
    // Stamp the window with the requester's workspace so manual UI-opened
    // tabs stay scoped to the workspace where the user clicked. If
    // ctx.workspaceId is null (no workspace context — e.g. CLI / agent
    // harness), the window stays globally visible (legacy behavior).
    const workspaceId = ctx.workspaceId ?? null

    if (typeof input === 'string') {
      return browserPaneManager.createInstance(input, { workspaceId })
    }

    if (input?.bindToSessionId) {
      return browserPaneManager.createForSession(input.bindToSessionId, {
        show: input.show ?? false,
        workspaceId,
      })
    }

    return browserPaneManager.createInstance(input?.id, { show: input?.show, workspaceId })
  })

  server.handle(RPC_CHANNELS.browserPane.DESTROY, (_ctx, id: string) => {
    browserPaneManager.destroyInstance(id)
  })

  server.handle(RPC_CHANNELS.browserPane.CLOSE_SESSION, (_ctx, id: string) => {
    browserPaneManager.closeBrowserSession(id)
  })

  server.handle(RPC_CHANNELS.browserPane.TAKEOVER, (_ctx, id: string, action: BrowserTakeoverPanelAction) => {
    const allowed: BrowserTakeoverPanelAction[] = ['take-over', 'give-back', 'done', 'skip', 'panel-closed', 'pause', 'step', 'resume']
    if (!allowed.includes(action)) throw new Error(`Unknown takeover action: ${String(action)}`)
    browserPaneManager.takeoverPanelAction(id, action)
  })

  server.handle(RPC_CHANNELS.browserPane.ANSWER_PAGE_CARD, async (_ctx, id: string, answer: BrowserPageCardAnswer) => {
    const types = ['dialog', 'print', 'file', 'field']
    if (!answer || typeof answer !== 'object' || !types.includes(answer.type) || typeof answer.id !== 'string') {
      throw new Error('Unknown page card answer')
    }
    return browserPaneManager.answerPageCard(id, answer)
  })

  server.handle(RPC_CHANNELS.browserPane.SIGN_IN, async (_ctx, id: string, action: unknown) => {
    if (typeof id !== 'string' || (action !== 'save' && action !== 'dismiss' && action !== 'forget')) throw new Error('Unknown sign-in action')
    return browserPaneManager.signInAction(id, action)
  })

  server.handle(RPC_CHANNELS.browserPane.DIAGNOSTICS, (_ctx, id: string) => {
    return browserPaneManager.getDiagnostics(id)
  })

  server.handle(RPC_CHANNELS.browserPane.CLEAR_DIAGNOSTICS, (_ctx, id: string) => {
    browserPaneManager.clearDiagnostics(id)
  })

  server.handle(RPC_CHANNELS.browserPane.STEPS, (_ctx, id: string) => {
    return browserPaneManager.getSteps(id)
  })

  server.handle(RPC_CHANNELS.browserPane.OPEN_STEP_ARTIFACT, (_ctx, id: string, filePath: string) => {
    return browserPaneManager.openStepArtifact(id, filePath)
  })

  server.handle(RPC_CHANNELS.browserPane.RECORD, (_ctx, id: string, op: 'start' | 'stop') => {
    if (op !== 'start' && op !== 'stop') throw new Error(`Unknown recording action: ${String(op)}`)
    return browserPaneManager.panelRecording(id, op)
  })

  // Select an element and Annotate (BRW-07)
  server.handle(RPC_CHANNELS.browserPane.PICK_ELEMENT, (_ctx, id: string) => {
    return browserPaneManager.pickElement(id)
  })

  server.handle(RPC_CHANNELS.browserPane.CANCEL_PICK, (_ctx, id: string) => {
    return browserPaneManager.cancelPick(id)
  })

  server.handle(RPC_CHANNELS.browserPane.ELEMENT_AT, (_ctx, id: string, x: number, y: number) => {
    return browserPaneManager.elementAt(id, Number(x), Number(y))
  })

  server.handle(RPC_CHANNELS.browserPane.CAPTURE_FOR_ANNOTATE, (_ctx, id: string) => {
    return browserPaneManager.captureForAnnotate(id)
  })

  server.handle(RPC_CHANNELS.browserPane.LIST, () => {
    // Return all instances. Workspace isolation is enforced renderer-side
    // (filterInstancesForWorkspace), which knows BOTH the local workspace id
    // and the remote-mirror workspace id for the active workspace. A server-
    // side filter on ctx.workspaceId would miss remote-stamped tabs because
    // ctx.workspaceId is always the local id (set by updateClientWorkspace).
    return browserPaneManager.listInstances()
  })

  server.handle(RPC_CHANNELS.browserPane.NAVIGATE, async (_ctx, id: string, url: string) => {
    try {
      return await browserPaneManager.navigate(id, url)
    } catch (err) {
      platform.logger.error(`[browser-pane] navigate failed for ${id}:`, err)
      throw err
    }
  })

  server.handle(RPC_CHANNELS.browserPane.GO_BACK, async (_ctx, id: string) => {
    try {
      return await browserPaneManager.goBack(id)
    } catch (err) {
      platform.logger.error(`[browser-pane] goBack failed for ${id}:`, err)
      throw err
    }
  })

  server.handle(RPC_CHANNELS.browserPane.GO_FORWARD, async (_ctx, id: string) => {
    try {
      return await browserPaneManager.goForward(id)
    } catch (err) {
      platform.logger.error(`[browser-pane] goForward failed for ${id}:`, err)
      throw err
    }
  })

  server.handle(RPC_CHANNELS.browserPane.RELOAD, (_ctx, id: string) => {
    browserPaneManager.reload(id)
  })

  server.handle(RPC_CHANNELS.browserPane.STOP, (_ctx, id: string) => {
    browserPaneManager.stop(id)
  })

  server.handle(RPC_CHANNELS.browserPane.FOCUS, (_ctx, id: string) => {
    browserPaneManager.focus(id)
  })

  // Dock into the requesting app window's browser pane. The renderer reports CSS px; views are
  // placed in DIP, so scale by the window's zoom factor.
  server.handle(RPC_CHANNELS.browserPane.DOCK, (ctx, id: string, rect: DockRect) => {
    const host = deps.windowManager?.getWindowByWebContentsId(ctx.webContentsId!)
    if (!host || host.isDestroyed()) return
    const zoom = host.webContents.getZoomFactor() || 1
    browserPaneManager.dock(id, host, {
      x: Math.round(rect.x * zoom),
      y: Math.round(rect.y * zoom),
      width: Math.max(0, Math.round(rect.width * zoom)),
      height: Math.max(0, Math.round(rect.height * zoom)),
    })
  })

  server.handle(RPC_CHANNELS.browserPane.UNDOCK, (_ctx, id: string) => {
    browserPaneManager.undock(id)
  })

  server.handle(RPC_CHANNELS.browserPane.LAUNCH, async (ctx, payload: BrowserEmptyStateLaunchPayload) => {
    try {
      return await browserPaneManager.handleEmptyStateLaunchFromRenderer(ctx.webContentsId!, payload)
    } catch (err) {
      platform.logger.error('[browser-pane] empty-state launch IPC failed:', err)
      throw err
    }
  })

  server.handle(RPC_CHANNELS.browserPane.SNAPSHOT, async (_ctx, id: string) => {
    try {
      return await browserPaneManager.getAccessibilitySnapshot(id)
    } catch (err) {
      platform.logger.error(`[browser-pane] snapshot failed for ${id}:`, err)
      throw err
    }
  })

  server.handle(RPC_CHANNELS.browserPane.CLICK, async (_ctx, id: string, ref: string) => {
    try {
      return await browserPaneManager.clickElement(id, ref)
    } catch (err) {
      platform.logger.error(`[browser-pane] click failed for ${id} ref=${ref}:`, err)
      throw err
    }
  })

  server.handle(RPC_CHANNELS.browserPane.FILL, async (_ctx, id: string, ref: string, value: string) => {
    try {
      return await browserPaneManager.fillElement(id, ref, value)
    } catch (err) {
      platform.logger.error(`[browser-pane] fill failed for ${id} ref=${ref}:`, err)
      throw err
    }
  })

  server.handle(RPC_CHANNELS.browserPane.SELECT, async (_ctx, id: string, ref: string, value: string) => {
    try {
      return await browserPaneManager.selectOption(id, ref, value)
    } catch (err) {
      platform.logger.error(`[browser-pane] select failed for ${id} ref=${ref}:`, err)
      throw err
    }
  })

  server.handle(RPC_CHANNELS.browserPane.SCREENSHOT, async (_ctx, id: string, options?: BrowserScreenshotOptions) => {
    try {
      const result = await browserPaneManager.screenshot(id, options)
      return {
        base64: result.imageBuffer.toString('base64'),
        imageFormat: result.imageFormat,
        metadata: result.metadata,
      }
    } catch (err) {
      platform.logger.error(`[browser-pane] screenshot failed for ${id}:`, err)
      throw err
    }
  })

  server.handle(RPC_CHANNELS.browserPane.EVALUATE, async (_ctx, id: string, expression: string) => {
    try {
      return await browserPaneManager.evaluate(id, expression)
    } catch (err) {
      platform.logger.error(`[browser-pane] evaluate failed for ${id}:`, err)
      throw err
    }
  })

  server.handle(RPC_CHANNELS.browserPane.SCROLL, async (_ctx, id: string, direction: string, amount?: number) => {
    const validDirections = ['up', 'down', 'left', 'right']
    if (!validDirections.includes(direction)) {
      throw new Error(`Invalid scroll direction: ${direction}`)
    }
    try {
      return await browserPaneManager.scroll(id, direction as 'up' | 'down' | 'left' | 'right', amount)
    } catch (err) {
      platform.logger.error(`[browser-pane] scroll failed for ${id}:`, err)
      throw err
    }
  })

  // Forward browser events to all locally-connected renderers. Workspace
  // isolation is enforced renderer-side (filterInstancesForWorkspace), which
  // handles both the local workspace id and the remote-mirror workspace id.
  //
  // We can't route STATE_CHANGED to `{ to: 'workspace', workspaceId }` here
  // because the broadcast routing uses the client's transport-level workspaceId
  // (the local Craft Agents window's id, set by `updateClientWorkspace`),
  // while remote-bridged instances are stamped with the remote server's
  // workspaceId. The two never match, so a workspace-targeted broadcast would
  // silently fail to reach the renderer. Broadcast to all + filter in the
  // renderer is the contract that actually works in both local-only and
  // remote-mirror deployments.
  browserPaneManager.onStateChange((info) => {
    pushTyped(server, RPC_CHANNELS.browserPane.STATE_CHANGED, { to: 'all' }, info)
  })

  browserPaneManager.onRemoved((id) => {
    pushTyped(server, RPC_CHANNELS.browserPane.REMOVED, { to: 'all' }, id)
  })

  browserPaneManager.onInteracted((id) => {
    pushTyped(server, RPC_CHANNELS.browserPane.INTERACTED, { to: 'all' }, id)
  })
}
