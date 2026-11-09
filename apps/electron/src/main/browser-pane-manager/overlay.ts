/**
 * The native agent-control overlay and toolbar layout.
 *
 * Part of BrowserPaneManager, split out of browser-pane-manager.ts (issue #90). Functions that take
 * `this: BrowserPaneManager` are the bodies of BrowserPaneManager methods; the class delegates to them.
 */

import { nativeTheme } from 'electron'
import { mainLog } from '../logger'
import { DEFAULT_THEME, loadAppTheme } from '@nexgile/shared/config'
import { getBrowserLiveFxCornerRadii } from '../../shared/browser-live-fx'
import { TOOLBAR_HEIGHT } from './constants'
import type { BrowserInstance } from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'

/** Resolve the app's current accent color as a concrete CSS value (not a var reference). */
export function getResolvedAccentColor(this: BrowserPaneManager): string {
  const isDark = nativeTheme.shouldUseDarkColors
  const userTheme = loadAppTheme()
  const accent = isDark
    ? (userTheme?.dark?.accent ?? userTheme?.accent ?? DEFAULT_THEME.dark!.accent!)
    : (userTheme?.accent ?? DEFAULT_THEME.accent!)
  return accent
}

export async function loadNativeOverlayPage(this: BrowserPaneManager, instance: BrowserInstance): Promise<void> {
  const liveFxPlatform: Parameters<typeof getBrowserLiveFxCornerRadii>[0] =
    process.platform === 'darwin' || process.platform === 'win32' || process.platform === 'linux'
      ? process.platform
      : 'other'
  const cornerRadii = getBrowserLiveFxCornerRadii(liveFxPlatform)

  const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      html, body {
        margin: 0;
        width: 100%;
        height: 100%;
        background: transparent;
        overflow: hidden;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      }
      #overlay {
        position: fixed;
        inset: 0;
        border: 2px solid transparent;
        border-top-left-radius: ${cornerRadii.topLeft};
        border-top-right-radius: ${cornerRadii.topRight};
        border-bottom-left-radius: ${cornerRadii.bottomLeft};
        border-bottom-right-radius: ${cornerRadii.bottomRight};
        box-sizing: border-box;
        pointer-events: none;
      }
      #chip {
        position: fixed;
        top: 8px;
        right: 8px;
        padding: 4px 8px;
        border-radius: 7px;
        background: rgba(2, 6, 23, 0.82);
        color: rgba(236, 254, 255, 0.95);
        font-size: 11px;
        line-height: 1.2;
        backdrop-filter: blur(4px);
        max-width: calc(100vw - 16px);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #shield {
        position: fixed;
        inset: 0;
        pointer-events: none;
        cursor: default;
      }
    </style>
  </head>
  <body>
    <div id="overlay">
      <div id="shield"></div>
      <div id="chip">Agent is working…</div>
    </div>
  </body>
</html>`

  try {
    await instance.nativeOverlayView.webContents.loadURL(`data:text/html;charset=UTF-8,${encodeURIComponent(html)}`)
    instance.nativeOverlayReady = true
    mainLog.info(`[browser-pane] native overlay ready id=${instance.id} platform=${liveFxPlatform} corners=${cornerRadii.bottomLeft}/${cornerRadii.bottomRight}`)
    this.updateNativeOverlayState(instance)
  } catch (error) {
    instance.nativeOverlayReady = false
    mainLog.warn(`[browser-pane] native overlay load failed id=${instance.id}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export function updateNativeOverlayState(this: BrowserPaneManager, instance: BrowserInstance): void {
  const control = instance.agentControl
  const agentActive = !!control?.active
  const menuActive = !!instance.toolbarMenuOverlayActive
  const shouldShow = agentActive || menuActive

  const host = this.getViewHost(instance)
  if (!shouldShow || !instance.nativeOverlayReady || host.win.isDestroyed()) {
    instance.nativeOverlayView.setBounds({ x: 0, y: 0, width: 0, height: 0 })
    if (!host.win.isDestroyed()) {
      host.win.setTopBrowserView(instance.toolbarView)
    }
    return
  }

  const overlayHeight = Math.max(100, host.height - TOOLBAR_HEIGHT)
  instance.nativeOverlayView.setBounds({ x: host.x, y: host.y + TOOLBAR_HEIGHT, width: host.width, height: overlayHeight })
  instance.nativeOverlayView.setAutoResize({ width: !host.docked, height: !host.docked })
  host.win.setTopBrowserView(instance.toolbarView)

  if (agentActive) {
    const label = this.getAgentControlLabel(control)
    const accent = this.getResolvedAccentColor()

    void instance.nativeOverlayView.webContents.executeJavaScript(`(() => {
        const overlay = document.getElementById('overlay');
        const chip = document.getElementById('chip');
        const shield = document.getElementById('shield');
        if (!overlay || !chip || !shield) return;

        overlay.style.borderColor = ${JSON.stringify(accent)};
        overlay.style.boxShadow = 'inset 0 0 0 1px color-mix(in oklab, ' + ${JSON.stringify(accent)} + ' 45%, transparent), inset 0 0 24px color-mix(in oklab, ' + ${JSON.stringify(accent)} + ' 28%, transparent)';
        chip.textContent = ${JSON.stringify(label)};
        chip.style.display = 'inline-flex';
        shield.style.pointerEvents = 'auto';
        shield.style.cursor = 'not-allowed';
        shield.style.background = 'rgba(2, 6, 23, 0.03)';
      })()`).catch(() => {})
    return
  }

  // Menu mode: transparent full-page tap-catcher, no visuals
  void instance.nativeOverlayView.webContents.executeJavaScript(`(() => {
      const overlay = document.getElementById('overlay');
      const chip = document.getElementById('chip');
      const shield = document.getElementById('shield');
      if (!overlay || !chip || !shield) return;

      overlay.style.borderColor = 'transparent';
      overlay.style.boxShadow = 'none';
      chip.style.display = 'none';
      shield.style.pointerEvents = 'auto';
      shield.style.cursor = 'default';
      shield.style.background = 'rgba(0, 0, 0, 0.001)';
    })()`).catch(() => {})
}

export function applyAgentControlLock(this: BrowserPaneManager, instance: BrowserInstance, active: boolean): void {
  const wantsLock = active && !!instance.agentControl?.active
  this.setRendersWhileHidden(instance, wantsLock)

  if (wantsLock && !instance.lockState.active) {
    instance.lockState.previousResizable = this.getWindowResizable(instance.window)
    this.setWindowResizable(instance.window, false)
    instance.lockState.active = true
    mainLog.info(`[browser-pane] interaction lock enabled id=${instance.id}`)
    return
  }

  if (!wantsLock && instance.lockState.active) {
    this.setWindowResizable(instance.window, instance.lockState.previousResizable)
    instance.lockState.active = false
    mainLog.info(`[browser-pane] interaction lock released id=${instance.id}`)
  }
}
