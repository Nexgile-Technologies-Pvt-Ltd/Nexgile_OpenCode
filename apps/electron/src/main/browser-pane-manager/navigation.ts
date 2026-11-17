/**
 * Navigation, focus and hiding of browser windows.
 *
 * Part of BrowserPaneManager, split out of browser-pane-manager.ts (issue #90). Functions that take
 * `this: BrowserPaneManager` are the bodies of BrowserPaneManager methods; the class delegates to them.
 */

import { mainLog } from '../logger'
import type { BrowserPaneManager } from '../browser-pane-manager'
import { ERR_BLOCKED_BY_CLIENT, SitePolicyBlockedError } from './site-policy'
import { noteUnloadRetry } from './page-cards'
import { prepareEnvironmentNetwork } from './environment-network'

export async function navigate(this: BrowserPaneManager, id: string, url: string): Promise<{ url: string; title: string; notes?: string[] }> {
  const instance = this.requireAliveInstance(id)

  let normalizedUrl = url.trim()
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(normalizedUrl)
  const isAbout = normalizedUrl.startsWith('about:')
  if (!hasScheme && !isAbout) {
    const looksLikeHost = /^(localhost|\d{1,3}(?:\.\d{1,3}){3}|[\w-]+(?:\.[\w-]+)+)(?::\d+)?(?:\/|$)/i.test(normalizedUrl)
    if (looksLikeHost) {
      normalizedUrl = `https://${normalizedUrl}`
    } else {
      normalizedUrl = `https://duckduckgo.com/?q=${encodeURIComponent(normalizedUrl)}`
    }
  }

  // Site allow-list / block-list (issue #16): show why on the page, and give the caller (the agent's
  // navigate command, the address bar) a clear error instead of a generic load failure.
  // The load still goes ahead: the browser session cancels it before anything reaches the site, and
  // the page (a history entry for the refused address, as in Chrome) explains why.
  const decision = this.checkSitePolicy(normalizedUrl, instance)
  if (!decision.allowed) {
    mainLog.warn(`[browser-pane] navigate refused by site policy id=${id} url=${normalizedUrl} reason=${decision.reason}`)
    this.watchBlockedLoads(instance.pageView.webContents)
    await instance.pageView.webContents.loadURL(normalizedUrl).catch(() => {
      // ERR_BLOCKED_BY_CLIENT, expected
    })
    throw new SitePolicyBlockedError(normalizedUrl, decision)
  }

  const timeoutMs = 30_000
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null

  // The environment's proxy and client certificates, then its saved sign-in (BRW-12)
  await prepareEnvironmentNetwork.call(this, instance, normalizedUrl).catch((error: unknown) => {
    mainLog.warn(`[browser-pane] environment network not applied id=${id}: ${error instanceof Error ? error.message : String(error)}`)
  })
  const notes = await this.prepareSignInNavigation(instance, normalizedUrl).catch(() => [] as string[])

  try {
    const loaded = (async () => {
      await this.initialPageLoads.get(instance)
      this.requireAliveInstance(id)
      noteUnloadRetry(instance, () => { void instance.pageView.webContents.loadURL(normalizedUrl).catch(() => {}) })
      await instance.pageView.webContents.loadURL(normalizedUrl)
    })()
    const timeout = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => reject(new Error(`Navigation to "${normalizedUrl}" timed out after ${timeoutMs / 1000}s`)), timeoutMs)
    })
    await Promise.race([loaded, timeout])
    this.pushToolbarState(instance)

    return { url: instance.currentUrl, title: instance.title, ...(notes.length > 0 ? { notes } : {}) }
  } catch (error) {
    // Allowed address, but it redirected to a site the policy refuses (issue #16).
    const failure = error as { errno?: number; url?: string }
    if (failure?.errno === ERR_BLOCKED_BY_CLIENT && typeof failure.url === 'string') {
      const redirected = this.checkSitePolicy(failure.url, instance)
      if (!redirected.allowed) throw new SitePolicyBlockedError(failure.url, redirected)
    }
    throw error
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle)
    }
  }
}

export function focus(this: BrowserPaneManager, id: string): void {
  const instance = this.instances.get(id)
  if (!instance) return

  // Docked: it shows in the app window's pane; focus the page there instead of popping its window
  if (instance.dock && !instance.dock.host.isDestroyed()) {
    instance.dock.host.focus()
    if (!instance.pageView.webContents.isDestroyed()) instance.pageView.webContents.focus()
    return
  }

  const win = instance.window
  if (win.isDestroyed()) return

  // If toolbar hasn't painted yet, defer showing until markToolbarReady runs.
  // Token guard prevents stale deferred focus from showing after hide/destroy.
  if (!instance.toolbarReady) {
    if (instance.pendingShowOnReady) return
    instance.pendingShowOnReady = true
    const token = ++instance.pendingShowToken
    mainLog.info(`[browser-pane] focus deferred until ready id=${instance.id} token=${token}`)
    return
  }

  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()

  instance.isVisible = true
  this.emitStateChange(instance)
}

export function hide(this: BrowserPaneManager, id: string): void {
  const instance = this.instances.get(id)
  if (!instance) return

  // Re-entrancy guard: bail if a hide is already in progress. Prevents the
  // 'close' listener from re-entering hide() during teardown, which can crash
  // Chromium's compositor when the BrowserView is mid-load.
  if (instance.isHiding) return

  // Docked: hand the views back to the (hidden) window; the pane closes on the state change
  if (instance.dock) {
    this.undock(id)
    return
  }

  const win = instance.window
  if (win.isDestroyed()) return

  instance.isHiding = true

  // Cancel any deferred show request queued before toolbar was ready.
  if (instance.pendingShowOnReady) {
    instance.pendingShowOnReady = false
    instance.pendingShowToken += 1
  }

  this.forceCloseToolbarMenu(instance, 'window-hide')

  // Cancel an in-flight page load before hiding. Hiding the window while the
  // BrowserView is still loading can trigger a Chromium compositor assertion
  // and kill the main process.
  if (instance.isLoading) {
    try {
      const pageWc = instance.pageView.webContents
      if (!pageWc.isDestroyed()) pageWc.stop()
    } catch (error) {
      mainLog.warn(`[browser-pane] failed to stop page load before hide id=${id}: ${(error as Error)?.message ?? error}`)
    }
  }

  win.hide()

  instance.isVisible = false

  // Defer the state-change callback so native window teardown completes before
  // listeners (which may touch BrowserView/Chromium internals) run.
  queueMicrotask(() => {
    instance.isHiding = false
    this.emitStateChange(instance)
  })
}
