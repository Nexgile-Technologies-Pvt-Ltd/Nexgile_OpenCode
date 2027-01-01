/**
 * The Browser panel's channels (`browserPane`), for any browser host (RUN-14 step 2): the desktop's
 * `BrowserPaneManager` (apps/electron registers it through `handlers/browser.ts`) and the cloud runner's
 * headless one. Both implement {@link IBrowserPanelHost}.
 *
 * Windows: the desktop places native views in its app windows, so it passes `windows` (the window a
 * `dock` rectangle is in, and its zoom). The cloud has none: without `windows`, `dock`, `undock` and
 * `focus` resolve and do nothing.
 *
 * Who calls: every channel that can tell members apart passes {@link browserPanelCallerOf} (the desktop's
 * host ignores it), and before each channel on one browser the host's `checkPanelCall` (the cloud's
 * take-over and sign-in rules; the desktop has none) may refuse it.
 *
 * The live view (`registerBrowserLiveViewHandlers`, RUN-14 step 3) is the cloud's only: `watch`,
 * `unwatch`, `frame-ack`, `input`, `set-view-size`, and `frame` pushed to the one client that watches.
 */
import { checkedTarget, CodedError, RPC_CHANNELS, type BrowserEmptyStateLaunchPayload, type BrowserPageCardAnswer, type BrowserPaneCreateOptions, type BrowserPanelWatchOptions, type BrowserTakeoverPanelAction } from '@nexgile/shared/protocol'
import { pushTyped, type RequestContext, type RpcServer } from '@nexgile/server-core/transport'
import type { BrowserPanelCaller, BrowserScreenshotOptions, DockRect, IBrowserLiveViewHost, IBrowserPanelHost } from '../browser-panel-host-interface.ts'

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
  RPC_CHANNELS.browserPane.LOOK_AT_ELEMENT,
  RPC_CHANNELS.browserPane.PAGE_EDITS,
  RPC_CHANNELS.browserPane.EDIT_PAGE,
  RPC_CHANNELS.browserPane.EDIT_PICTURES,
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

/** Where errors of the panel's calls are written. */
export interface BrowserPaneHandlerLog {
  error(message: string, ...rest: unknown[]): void
}

export interface BrowserPaneHandlerOptions<TWindow> {
  /**
   * The desktop's windows: the app window that sent a `dock` (by its web contents) and its zoom factor,
   * or null when it is gone. Without it (the cloud), `dock`, `undock` and `focus` do nothing.
   */
  windows?: {
    dockTarget(ctx: RequestContext): { window: TWindow; zoom: number } | null
  }
  log?: BrowserPaneHandlerLog
  /** Whether changes by hand on a page are offered (SHW-5, the cloud's `cloud.page_edits`). Without it they are, as on the desktop. */
  isPageEditsOn?: () => boolean
}

export function registerBrowserPaneHandlers<TWindow>(server: RpcServer, browserPaneManager: IBrowserPanelHost<TWindow>, options: BrowserPaneHandlerOptions<TWindow> = {}): void {
  const platform = { logger: options.log ?? console }
  const windows = options.windows
  const isPageEditsOn = options.isPageEditsOn ?? (() => true)
  /** The host's rules for `channel` on browser `id` (the cloud's); throws the refusal. */
  const checkCall = (ctx: RequestContext, id: string, channel: string): void => {
    browserPaneManager.checkPanelCall?.(id, channel, browserPanelCallerOf(ctx))
  }

  server.handle(RPC_CHANNELS.browserPane.CREATE, (ctx, input?: string | BrowserPaneCreateOptions) => {
    // Stamp the window with the requester's workspace so manual UI-opened
    // tabs stay scoped to the workspace where the user clicked. If
    // ctx.workspaceId is null (no workspace context — e.g. CLI / agent
    // harness), the window stays globally visible (legacy behavior).
    const workspaceId = ctx.workspaceId ?? null

    const caller = browserPanelCallerOf(ctx)
    if (typeof input === 'string') {
      return browserPaneManager.createInstance(input, { workspaceId }, caller)
    }

    if (input?.bindToSessionId) {
      return browserPaneManager.createForSession(input.bindToSessionId, {
        show: input.show ?? false,
        workspaceId,
      })
    }

    return browserPaneManager.createInstance(input?.id, { show: input?.show, workspaceId }, caller)
  })

  server.handle(RPC_CHANNELS.browserPane.DESTROY, (ctx, id: string) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.DESTROY)
    browserPaneManager.destroyInstance(id)
  })

  server.handle(RPC_CHANNELS.browserPane.CLOSE_SESSION, (ctx, id: string) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.CLOSE_SESSION)
    browserPaneManager.closeBrowserSession(id)
  })

  server.handle(RPC_CHANNELS.browserPane.TAKEOVER, (ctx, id: string, action: BrowserTakeoverPanelAction) => {
    const allowed: BrowserTakeoverPanelAction[] = ['take-over', 'give-back', 'done', 'skip', 'panel-closed', 'pause', 'step', 'resume']
    if (!allowed.includes(action)) throw new Error(`Unknown takeover action: ${String(action)}`)
    browserPaneManager.takeoverPanelAction(id, action, browserPanelCallerOf(ctx))
  })

  server.handle(RPC_CHANNELS.browserPane.ANSWER_PAGE_CARD, async (ctx, id: string, answer: BrowserPageCardAnswer) => {
    const types = ['dialog', 'print', 'file', 'field']
    if (!answer || typeof answer !== 'object' || !types.includes(answer.type) || typeof answer.id !== 'string') {
      throw new Error('Unknown page card answer')
    }
    return browserPaneManager.answerPageCard(id, answer, browserPanelCallerOf(ctx))
  })

  server.handle(RPC_CHANNELS.browserPane.SIGN_IN, async (ctx, id: string, action: unknown) => {
    if (typeof id !== 'string' || (action !== 'save' && action !== 'dismiss' && action !== 'forget' && action !== 'share')) throw new Error('Unknown sign-in action')
    // The cloud: only a member who may act on the browser (RUN-18)
    checkCall(ctx, id, RPC_CHANNELS.browserPane.SIGN_IN)
    return browserPaneManager.signInAction(id, action, browserPanelCallerOf(ctx))
  })

  server.handle(RPC_CHANNELS.browserPane.DIAGNOSTICS, (ctx, id: string) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.DIAGNOSTICS)
    return browserPaneManager.getDiagnostics(id)
  })

  server.handle(RPC_CHANNELS.browserPane.CLEAR_DIAGNOSTICS, (ctx, id: string) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.CLEAR_DIAGNOSTICS)
    browserPaneManager.clearDiagnostics(id)
  })

  server.handle(RPC_CHANNELS.browserPane.STEPS, (ctx, id: string) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.STEPS)
    return browserPaneManager.getSteps(id)
  })

  server.handle(RPC_CHANNELS.browserPane.OPEN_STEP_ARTIFACT, (ctx, id: string, filePath: string) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.OPEN_STEP_ARTIFACT)
    return browserPaneManager.openStepArtifact(id, filePath)
  })

  server.handle(RPC_CHANNELS.browserPane.RECORD, (ctx, id: string, op: 'start' | 'stop') => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.RECORD)
    if (op !== 'start' && op !== 'stop') throw new Error(`Unknown recording action: ${String(op)}`)
    return browserPaneManager.panelRecording(id, op)
  })

  // Select an element and Annotate (BRW-07)
  server.handle(RPC_CHANNELS.browserPane.PICK_ELEMENT, (ctx, id: string, how?: { edit?: unknown }) => {
    const caller = browserPanelCallerOf(ctx)
    return how?.edit === true && isPageEditsOn() ? browserPaneManager.pickElement(id, caller, { edit: true }) : browserPaneManager.pickElement(id, caller)
  })

  // Changes by hand on the page (SHW-5)
  const pageEditorFor = (ctx: RequestContext, id: string, channel: string) => {
    if (!isPageEditsOn()) throw new CodedError('NOT_OFFERED_IN_CLOUD', 'Changing a page by hand is switched off.')
    checkCall(ctx, id, channel)
    return browserPaneManager.pageEditor(id)
  }

  server.handle(RPC_CHANNELS.browserPane.LOOK_AT_ELEMENT, async (ctx, id: string, path: unknown) => {
    const editor = pageEditorFor(ctx, id, RPC_CHANNELS.browserPane.LOOK_AT_ELEMENT)
    if (path !== null) return editor.look({ path: checkedTarget({ path, tagName: 'x' }).path })
    await editor.leave()
    return null
  })

  server.handle(RPC_CHANNELS.browserPane.PAGE_EDITS, (ctx, id: string) => pageEditorFor(ctx, id, RPC_CHANNELS.browserPane.PAGE_EDITS).list())

  server.handle(RPC_CHANNELS.browserPane.EDIT_PAGE, (ctx, id: string, rev: unknown, edits: unknown) => pageEditorFor(ctx, id, RPC_CHANNELS.browserPane.EDIT_PAGE).set(rev, edits))

  server.handle(RPC_CHANNELS.browserPane.EDIT_PICTURES, (ctx, id: string) => pageEditorFor(ctx, id, RPC_CHANNELS.browserPane.EDIT_PICTURES).pictures())

  server.handle(RPC_CHANNELS.browserPane.CANCEL_PICK, (ctx, id: string) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.CANCEL_PICK)
    return browserPaneManager.cancelPick(id)
  })

  server.handle(RPC_CHANNELS.browserPane.ELEMENT_AT, (ctx, id: string, x: number, y: number) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.ELEMENT_AT)
    return browserPaneManager.elementAt(id, Number(x), Number(y))
  })

  server.handle(RPC_CHANNELS.browserPane.CAPTURE_FOR_ANNOTATE, (ctx, id: string) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.CAPTURE_FOR_ANNOTATE)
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

  server.handle(RPC_CHANNELS.browserPane.NAVIGATE, async (ctx, id: string, url: string) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.NAVIGATE)
    try {
      return await browserPaneManager.navigate(id, url)
    } catch (err) {
      platform.logger.error(`[browser-pane] navigate failed for ${id}:`, err)
      throw err
    }
  })

  server.handle(RPC_CHANNELS.browserPane.GO_BACK, async (ctx, id: string) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.GO_BACK)
    try {
      return await browserPaneManager.goBack(id)
    } catch (err) {
      platform.logger.error(`[browser-pane] goBack failed for ${id}:`, err)
      throw err
    }
  })

  server.handle(RPC_CHANNELS.browserPane.GO_FORWARD, async (ctx, id: string) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.GO_FORWARD)
    try {
      return await browserPaneManager.goForward(id)
    } catch (err) {
      platform.logger.error(`[browser-pane] goForward failed for ${id}:`, err)
      throw err
    }
  })

  server.handle(RPC_CHANNELS.browserPane.RELOAD, (ctx, id: string) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.RELOAD)
    browserPaneManager.reload(id)
  })

  server.handle(RPC_CHANNELS.browserPane.STOP, (ctx, id: string) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.STOP)
    browserPaneManager.stop(id)
  })

  server.handle(RPC_CHANNELS.browserPane.FOCUS, (_ctx, id: string) => {
    // No window to bring forward in the cloud
    if (!windows) return
    browserPaneManager.focus(id)
  })

  // Dock into the requesting app window's browser pane. The renderer reports CSS px; views are
  // placed in DIP, so scale by the window's zoom factor.
  server.handle(RPC_CHANNELS.browserPane.DOCK, (ctx, id: string, rect: DockRect) => {
    const target = windows?.dockTarget(ctx)
    if (!target) return
    const zoom = target.zoom || 1
    browserPaneManager.dock(id, target.window, {
      x: Math.round(rect.x * zoom),
      y: Math.round(rect.y * zoom),
      width: Math.max(0, Math.round(rect.width * zoom)),
      height: Math.max(0, Math.round(rect.height * zoom)),
    })
  })

  server.handle(RPC_CHANNELS.browserPane.UNDOCK, (_ctx, id: string) => {
    if (!windows) return
    browserPaneManager.undock(id)
  })

  server.handle(RPC_CHANNELS.browserPane.LAUNCH, async (ctx, payload: BrowserEmptyStateLaunchPayload) => {
    try {
      return await browserPaneManager.handleEmptyStateLaunchFromRenderer(ctx.webContentsId, payload, browserPanelCallerOf(ctx))
    } catch (err) {
      platform.logger.error('[browser-pane] empty-state launch IPC failed:', err)
      throw err
    }
  })

  server.handle(RPC_CHANNELS.browserPane.SNAPSHOT, async (ctx, id: string) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.SNAPSHOT)
    try {
      return await browserPaneManager.getAccessibilitySnapshot(id)
    } catch (err) {
      platform.logger.error(`[browser-pane] snapshot failed for ${id}:`, err)
      throw err
    }
  })

  server.handle(RPC_CHANNELS.browserPane.CLICK, async (ctx, id: string, ref: string) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.CLICK)
    try {
      return await browserPaneManager.clickElement(id, ref)
    } catch (err) {
      platform.logger.error(`[browser-pane] click failed for ${id} ref=${ref}:`, err)
      throw err
    }
  })

  server.handle(RPC_CHANNELS.browserPane.FILL, async (ctx, id: string, ref: string, value: string) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.FILL)
    try {
      return await browserPaneManager.fillElement(id, ref, value)
    } catch (err) {
      platform.logger.error(`[browser-pane] fill failed for ${id} ref=${ref}:`, err)
      throw err
    }
  })

  server.handle(RPC_CHANNELS.browserPane.SELECT, async (ctx, id: string, ref: string, value: string) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.SELECT)
    try {
      return await browserPaneManager.selectOption(id, ref, value)
    } catch (err) {
      platform.logger.error(`[browser-pane] select failed for ${id} ref=${ref}:`, err)
      throw err
    }
  })

  server.handle(RPC_CHANNELS.browserPane.SCREENSHOT, async (ctx, id: string, options?: BrowserScreenshotOptions) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.SCREENSHOT)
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

  server.handle(RPC_CHANNELS.browserPane.EVALUATE, async (ctx, id: string, expression: string) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.EVALUATE)
    try {
      return await browserPaneManager.evaluate(id, expression)
    } catch (err) {
      platform.logger.error(`[browser-pane] evaluate failed for ${id}:`, err)
      throw err
    }
  })

  server.handle(RPC_CHANNELS.browserPane.SCROLL, async (ctx, id: string, direction: string, amount?: number) => {
    checkCall(ctx, id, RPC_CHANNELS.browserPane.SCROLL)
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

  browserPaneManager.onRemoved((id, end) => {
    pushTyped(server, RPC_CHANNELS.browserPane.REMOVED, { to: 'all' }, id, ...(end ? [end] as const : []))
  })

  browserPaneManager.onInteracted((id) => {
    pushTyped(server, RPC_CHANNELS.browserPane.INTERACTED, { to: 'all' }, id)
  })
}

/** The live view's request channels (the runner's; the desktop never registers them). */
export const LIVE_VIEW_CHANNELS = [
  RPC_CHANNELS.browserPane.WATCH,
  RPC_CHANNELS.browserPane.UNWATCH,
  RPC_CHANNELS.browserPane.FRAME_ACK,
  RPC_CHANNELS.browserPane.INPUT,
  RPC_CHANNELS.browserPane.SET_VIEW_SIZE,
] as const

/**
 * Who calls: the client and the member of its token (RUN-01's principal). Without a principal (a
 * server that does not authenticate) the client stands for itself, as the workspace's owner.
 */
export function browserPanelCallerOf(ctx: RequestContext): BrowserPanelCaller {
  const principal = ctx.principal
  if (!principal) return { clientId: ctx.clientId, sub: ctx.clientId, name: '', role: 'owner' }
  return { clientId: ctx.clientId, sub: principal.sub, name: principal.name, role: principal.role === 'platform' ? 'viewer' : principal.role, ...(principal.rights ? { rights: principal.rights } : {}) }
}

const instanceIdOf = (id: unknown): string => {
  if (typeof id !== 'string' || id.length === 0 || id.length > 200) throw new Error('A browser is named by its id.')
  return id
}

export function registerBrowserLiveViewHandlers(server: RpcServer, host: IBrowserLiveViewHost): void {
  server.handle(RPC_CHANNELS.browserPane.WATCH, (ctx, id: unknown, options?: BrowserPanelWatchOptions) => {
    return host.watch(instanceIdOf(id), options, browserPanelCallerOf(ctx))
  })
  server.handle(RPC_CHANNELS.browserPane.UNWATCH, (ctx, id: unknown) => {
    host.unwatch(instanceIdOf(id), browserPanelCallerOf(ctx))
  })
  server.handle(RPC_CHANNELS.browserPane.FRAME_ACK, (ctx, id: unknown, seq: unknown) => {
    host.frameAck(instanceIdOf(id), seq, browserPanelCallerOf(ctx))
  })
  server.handle(RPC_CHANNELS.browserPane.INPUT, (ctx, id: unknown, input: unknown) => {
    return host.panelInput(instanceIdOf(id), input, browserPanelCallerOf(ctx))
  })
  server.handle(RPC_CHANNELS.browserPane.SET_VIEW_SIZE, (ctx, id: unknown, size: unknown) => {
    return host.setViewSize(instanceIdOf(id), size, browserPanelCallerOf(ctx))
  })
  host.onFrame((clientId, instanceId, frame) => {
    pushTyped(server, RPC_CHANNELS.browserPane.FRAME, { to: 'client', clientId }, instanceId, frame)
  })
}
