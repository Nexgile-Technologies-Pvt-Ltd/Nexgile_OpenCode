/**
 * The empty-state page, deep links from it, and the toolbar page and its IPC.
 *
 * Part of BrowserPaneManager, split out of browser-pane-manager.ts (issue #90). Functions that take
 * `this: BrowserPaneManager` are the bodies of BrowserPaneManager methods; the class delegates to them.
 */

import { ipcMain, shell } from 'electron'
import { mainLog } from '../logger'
import { NEXGILE_DEEPLINK_SCHEME_PREFIX, TOOLBAR_CHANNELS } from './constants'
import type { BrowserInstance } from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'
import { SitePolicyBlockedError } from './site-policy'

/** `fromApp`: the app's own new-tab page asks, not a page of the web (`DeepLinkNavigation.fromApp`). */
export async function handleDeepLinkUrl(this: BrowserPaneManager, url: string, fromApp = false): Promise<void> {
  if (!url.startsWith(NEXGILE_DEEPLINK_SCHEME_PREFIX)) return

  try {
    if (!this.windowManager) {
      mainLog.warn('[browser-pane] window manager unavailable for deep-link handling, falling back to shell.openExternal')
      await shell.openExternal(url)
      return
    }

    const { handleDeepLink } = await import('../deep-link')
    const sink = this.windowManager.getRpcEventSink() ?? undefined
    const resolver = (wcId: number) => this.windowManager?.getClientIdForWindow(wcId)
    const result = await handleDeepLink(url, this.windowManager, sink, resolver, undefined, fromApp)
    if (!result.success) {
      mainLog.warn(`[browser-pane] deep-link handling failed: ${result.error ?? 'unknown error'} url=${url}`)
    }
  } catch (error) {
    mainLog.warn(`[browser-pane] deep-link handling threw, falling back to shell.openExternal: ${error instanceof Error ? error.message : String(error)}`)
    await shell.openExternal(url)
  }
}

export async function maybeHandleEmptyStateLaunch(this: BrowserPaneManager, instance: BrowserInstance, url: string): Promise<boolean> {
  if (!this.isBrowserEmptyStateUrl(url) || !url.includes('#launch=')) {
    return false
  }

  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }

  const hash = parsed.hash.startsWith('#') ? parsed.hash.slice(1) : parsed.hash
  const launchPayload = hash.startsWith('launch=') ? hash.slice('launch='.length) : hash
  if (!launchPayload) return false

  const params = new URLSearchParams(launchPayload)
  const route = params.get('route')
  const token = params.get('ts') ?? route ?? null

  if (!route) {
    mainLog.warn(`[browser-pane] empty-state launch missing route id=${instance.id}`)
    return false
  }

  const handled = await this.triggerEmptyStateRouteLaunch(instance, route, token, 'hash')

  try {
    await instance.pageView.webContents.executeJavaScript(
      "if (window.location.hash.includes('launch=')) history.replaceState(null, '', window.location.pathname + window.location.search);",
    )
  } catch {
    // Best effort cleanup only
  }

  return handled
}

export async function loadToolbarFallback(this: BrowserPaneManager, instance: BrowserInstance, reason: string): Promise<void> {
  const safeReason = reason.replace(/[<>&]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[ch] || ch))
  const html = `<!doctype html>
<html>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Browser Toolbar Error</title>
    <style>
      html, body { margin: 0; padding: 0; height: 100%; font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #fafafb; color: #1f2937; }
      @media (prefers-color-scheme: dark) { html, body { background: #2b292e; color: #e5e7eb; } }
      .wrap { height: 100%; display: flex; align-items: center; justify-content: center; }
      .card { max-width: 640px; margin: 0 20px; padding: 14px 16px; border-radius: 10px; background: rgba(127,127,127,0.12); font-size: 12px; line-height: 1.45; }
      .title { font-weight: 600; margin-bottom: 6px; }
      .muted { opacity: 0.8; }
    </style>
  </head>
  <body>
    <div class="wrap">
      <div class="card">
        <div class="title">Browser toolbar failed to load</div>
        <div class="muted">The page area still works, but toolbar UI is unavailable. Try reopening the browser window.</div>
        <div class="muted" style="margin-top: 8px; word-break: break-word;">Reason: ${safeReason}</div>
      </div>
    </div>
  </body>
</html>`

  try {
    await instance.toolbarView.webContents.loadURL(`data:text/html;charset=UTF-8,${encodeURIComponent(html)}`)
    mainLog.warn(`[browser-pane] Loaded toolbar fallback id=${instance.id}`)
  } catch (error) {
    mainLog.error(`[browser-pane] Failed to load toolbar fallback id=${instance.id}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export function pushToolbarState(this: BrowserPaneManager, instance: BrowserInstance): void {
  if (instance.window.isDestroyed() || instance.toolbarView.webContents.isDestroyed()) return
  const state = {
    url: instance.currentUrl,
    title: instance.title,
    isLoading: instance.isLoading,
    canGoBack: instance.canGoBack,
    canGoForward: instance.canGoForward,
    themeColor: instance.themeColor,
    docked: !!instance.dock,
    // The window's menu offers Bring back once the session has a Browser panel to go to (BRW-13)
    canBringBack: instance.everDocked || !!instance.boundSessionId || !!instance.ownerSessionId,
  }
  instance.toolbarView.webContents.send(TOOLBAR_CHANNELS.STATE_UPDATE, state)
}

/** Register IPC handlers for toolbar actions. Call once at app startup. */
export function registerToolbarIpc(this: BrowserPaneManager): void {
  const findInstance = (instanceId: string): BrowserInstance | undefined => {
    return this.instances.get(instanceId)
  }

  ipcMain.handle(TOOLBAR_CHANNELS.NAVIGATE, async (_event, instanceId: string, url: string) => {
    const inst = findInstance(instanceId)
    if (!inst) return
    try {
      await this.navigate(inst.id, url)
    } catch (error) {
      // The page already explains a site the policy refused (issue #16); nothing to report back.
      if (error instanceof SitePolicyBlockedError) return
      throw error
    }
  })

  ipcMain.handle(TOOLBAR_CHANNELS.GO_BACK, async (_event, instanceId: string) => {
    const inst = findInstance(instanceId)
    if (inst) await this.goBack(inst.id)
  })

  ipcMain.handle(TOOLBAR_CHANNELS.GO_FORWARD, async (_event, instanceId: string) => {
    const inst = findInstance(instanceId)
    if (inst) await this.goForward(inst.id)
  })

  ipcMain.handle(TOOLBAR_CHANNELS.RELOAD, async (_event, instanceId: string) => {
    const inst = findInstance(instanceId)
    if (inst) this.reload(inst.id)
  })

  ipcMain.handle(TOOLBAR_CHANNELS.STOP, async (_event, instanceId: string) => {
    const inst = findInstance(instanceId)
    if (inst) this.stop(inst.id)
  })

  ipcMain.handle(TOOLBAR_CHANNELS.MENU_GEOMETRY, async (_event, instanceId: string, open: boolean, height?: number) => {
    const inst = findInstance(instanceId)
    if (!inst) return

    const normalizedOpen = !!open
    const normalizedHeight = Math.max(0, Math.ceil(Number(height ?? 0)))

    if (!normalizedOpen) {
      this.forceCloseToolbarMenu(inst, 'renderer-close')
      return
    }

    const changed = !inst.toolbarMenuOpen
      || inst.toolbarMenuHeight !== normalizedHeight
      || !inst.toolbarMenuOverlayActive

    if (!changed) return

    inst.toolbarMenuOpen = true
    inst.toolbarMenuHeight = normalizedHeight
    inst.toolbarMenuOverlayActive = true
    this.layoutAllViews(inst)
  })

  ipcMain.handle(TOOLBAR_CHANNELS.HIDE, async (_event, instanceId: string) => {
    const inst = findInstance(instanceId)
    mainLog.info(`[browser-pane] toolbar ipc hide requested instanceId=${instanceId} resolved=${inst?.id ?? 'none'}`)
    if (inst) this.hide(inst.id)
  })

  ipcMain.handle(TOOLBAR_CHANNELS.BRING_BACK, async (_event, instanceId: string) => {
    const inst = findInstance(instanceId)
    mainLog.info(`[browser-pane] toolbar ipc bring back requested instanceId=${instanceId} resolved=${inst?.id ?? 'none'}`)
    if (inst) this.bringBack(inst.id)
  })

  ipcMain.handle(TOOLBAR_CHANNELS.DESTROY, async (_event, instanceId: string) => {
    const inst = findInstance(instanceId)
    mainLog.info(`[browser-pane] toolbar ipc destroy requested instanceId=${instanceId} resolved=${inst?.id ?? 'none'}`)
    if (inst) this.destroyInstance(inst.id)
  })

  mainLog.info('[browser-pane] Toolbar IPC handlers registered')
}
