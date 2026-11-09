/**
 * Destroying instances and laying out views.
 *
 * Part of BrowserPaneManager, split out of browser-pane-manager.ts (issue #90). Functions that take
 * `this: BrowserPaneManager` are the bodies of BrowserPaneManager methods; the class delegates to them.
 */

import { mainLog } from '../logger'
import { TOOLBAR_CHANNELS } from './constants'
import type { BrowserInstance } from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'

export function finalizeDestroyedInstance(this: BrowserPaneManager, instance: BrowserInstance, source: 'destroy' | 'closed'): void {
  if (!this.instances.has(instance.id)) {
    return
  }

  // Every step is guarded. The window and its popups may already be destroyed
  // here; an exception used to escape before `instances.delete`, leaving a dead
  // instance registered so every later browser_tool call failed with
  // "Object has been destroyed" until the app restarted (OSS #1059).
  this.destroyingIds.delete(instance.id)
  this.runCleanupStep(instance.id, 'closePopupsForParent', () => this.closePopupsForParent(instance.id, 'parent_destroy'))
  this.runCleanupStep(instance.id, 'applyAgentControlLock', () => this.applyAgentControlLock(instance, false))
  this.runCleanupStep(instance.id, 'updateNativeOverlayState', () => this.updateNativeOverlayState(instance))
  this.runCleanupStep(instance.id, 'cdp.detach', () => instance.cdp.detach())
  this.instances.delete(instance.id)
  this.removedCallback?.(instance.id)
  mainLog.info(`[browser-pane] Destroyed instance: ${instance.id} (${source})`)
}

export function forceCloseToolbarMenu(this: BrowserPaneManager, instance: BrowserInstance, reason: string): void {
  if (!instance.toolbarMenuOpen && instance.toolbarMenuHeight === 0 && !instance.toolbarMenuOverlayActive) {
    return
  }

  instance.toolbarMenuOpen = false
  instance.toolbarMenuHeight = 0
  instance.toolbarMenuOverlayActive = false
  this.layoutAllViews(instance)

  if (!instance.window.isDestroyed() && !instance.toolbarView.webContents.isDestroyed()) {
    instance.toolbarView.webContents.send(TOOLBAR_CHANNELS.FORCE_CLOSE_MENU, { reason })
  }
}
