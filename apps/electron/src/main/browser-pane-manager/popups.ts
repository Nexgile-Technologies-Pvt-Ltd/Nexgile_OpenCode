/**
 * Popup windows (sign-in and others) opened by pages.
 *
 * Part of BrowserPaneManager, split out of browser-pane-manager.ts (issue #90). Functions that take
 * `this: BrowserPaneManager` are the bodies of BrowserPaneManager methods; the class delegates to them.
 */

import { BrowserWindow } from 'electron'
import { mainLog } from '../logger'
import { originOf, isSignInPopupUrl } from './sign-in-popups'
import type { BrowserInstance } from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'

/**
 * Keep a browser window or popup out of the macOS Window menu, which lists the app windows
 * (`menu.ts`). These windows carry no title of their own, so they would show as the app's name.
 */
export function excludeFromWindowsMenu(window: BrowserWindow): void {
  if (process.platform === 'darwin') window.excludedFromShownWindowsMenu = true
}

export function registerPopupWindow(this: BrowserPaneManager, parentInstance: BrowserInstance, popupWindow: BrowserWindow, sourceUrl?: string): void {
  excludeFromWindowsMenu(popupWindow)
  const popupWcId = popupWindow.webContents.id
  this.popupWebContentsIdByWindow.set(popupWindow, popupWcId)
  const existingParent = this.popupParentByWebContentsId.get(popupWcId)
  if (existingParent && existingParent !== parentInstance.id) {
    this.unregisterPopupWindow(popupWindow, 'reparented')
  }

  let popups = this.popupWindowsByParentInstanceId.get(parentInstance.id)
  if (!popups) {
    popups = new Set<BrowserWindow>()
    this.popupWindowsByParentInstanceId.set(parentInstance.id, popups)
  }

  popups.add(popupWindow)
  this.popupParentByWebContentsId.set(popupWcId, parentInstance.id)

  const initialUrl = sourceUrl || popupWindow.webContents.getURL?.() || 'about:blank'
  this.popupOpenedOriginByWebContentsId.set(popupWcId, originOf(initialUrl))
  this.recordPopupEvent(parentInstance, { kind: 'opened', url: initialUrl })
  mainLog.info(`[browser-pane] popup created parent=${parentInstance.id} popupWebContentsId=${popupWcId} url=${initialUrl}`)

  popupWindow.webContents.on('did-navigate', (_event, urlFromEvent) => {
    const popupUrl = typeof popupWindow.webContents.getURL === 'function'
      ? popupWindow.webContents.getURL()
      : (urlFromEvent || initialUrl)
    mainLog.info(`[browser-pane] popup did-navigate parent=${parentInstance.id} popupWebContentsId=${popupWcId} url=${popupUrl}`)
  })

  popupWindow.webContents.on('did-redirect-navigation', (_event, popupUrl, isInPlace, isMainFrame) => {
    mainLog.info(
      `[browser-pane] popup redirect parent=${parentInstance.id} popupWebContentsId=${popupWcId} url=${popupUrl} inPlace=${isInPlace} mainFrame=${isMainFrame}`,
    )
  })

  popupWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return
    mainLog.warn(
      `[browser-pane] popup did-fail-load parent=${parentInstance.id} popupWebContentsId=${popupWcId} code=${errorCode} url=${validatedURL} error=${errorDescription}`,
    )
  })

  popupWindow.on('closed', () => {
    this.unregisterPopupWindow(popupWindow, 'closed')
  })
}

export function unregisterPopupWindow(this: BrowserPaneManager, popupWindow: BrowserWindow, reason: 'closed' | 'parent_destroy' | 'reparented'): void {
  // The popup is usually already destroyed here (`closed` fired), and reading
  // `popupWindow.webContents` would throw; use the id captured at registration.
  const popupWcId = this.popupWebContentsIdByWindow.get(popupWindow)
  if (popupWcId === undefined) return
  const parentId = this.popupParentByWebContentsId.get(popupWcId)
  if (!parentId) return

  this.popupParentByWebContentsId.delete(popupWcId)
  if (reason !== 'reparented') {
    this.popupWebContentsIdByWindow.delete(popupWindow)
    this.popupOpenedOriginByWebContentsId.delete(popupWcId)
  }

  const popups = this.popupWindowsByParentInstanceId.get(parentId)
  if (popups) {
    popups.delete(popupWindow)
    if (popups.size === 0) {
      this.popupWindowsByParentInstanceId.delete(parentId)
    }
  }

  mainLog.info(`[browser-pane] popup closed parent=${parentId} popupWebContentsId=${popupWcId} reason=${reason}`)
}

/**
 * A sign-in popup another browser window already has open for the same origin. Every window
 * shares one cookie partition, so one sign-in serves them all; parallel sessions each opened
 * their own Google account chooser (found 2026-10-11).
 */
export function findOpenSignInPopup(this: BrowserPaneManager, url: string, requesterId: string): { window: BrowserWindow; ownerInstanceId: string } | null {
  if (!isSignInPopupUrl(url)) return null
  const origin = originOf(url)
  for (const [ownerInstanceId, popups] of this.popupWindowsByParentInstanceId) {
    if (ownerInstanceId === requesterId) continue
    for (const popupWindow of popups) {
      if (popupWindow.isDestroyed()) continue
      const popupWcId = this.popupWebContentsIdByWindow.get(popupWindow)
      const openedOrigin = popupWcId === undefined ? undefined : this.popupOpenedOriginByWebContentsId.get(popupWcId)
      let currentOrigin: string | undefined
      try {
        currentOrigin = originOf(popupWindow.webContents.getURL())
      } catch {
        // closing
      }
      if (openedOrigin === origin || currentOrigin === origin) return { window: popupWindow, ownerInstanceId }
    }
  }
  return null
}

export function closePopupsForParent(this: BrowserPaneManager, parentId: string, reason: 'parent_destroy'): void {
  const popups = this.popupWindowsByParentInstanceId.get(parentId)
  if (!popups || popups.size === 0) return

  for (const popupWindow of Array.from(popups)) {
    const popupWcId = this.popupWebContentsIdByWindow.get(popupWindow)
    this.unregisterPopupWindow(popupWindow, reason)
    try {
      if (!popupWindow.isDestroyed()) {
        popupWindow.destroy()
      }
    } catch (error) {
      mainLog.warn(
        `[browser-pane] popup destroy failed parent=${parentId} popupWebContentsId=${popupWcId} reason=${reason} error=${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
}
