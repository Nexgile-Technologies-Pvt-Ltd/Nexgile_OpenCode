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
  if (!agentActive && instance.nativeOverlayReady && instance.lastActionVisual) {
    instance.lastActionVisual = null
    void instance.nativeOverlayView.webContents.executeJavaScript(CLEAR_AGENT_ACTIONS_SCRIPT).catch(() => {})
  }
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

// ---------------------------------------------------------------------------
// Show what the agent does in the browser (BRW-01): pointer, click ripple, target outline
// ---------------------------------------------------------------------------

export interface AgentActionVisual {
  /** Where the pointer goes (page CSS pixels). */
  point: { x: number; y: number }
  /** The element acted on, outlined. */
  box?: { x: number; y: number; width: number; height: number }
  /** Draw a ripple: the action is a click. */
  click?: boolean
}

/** The script the overlay page runs to draw one action. Never shows what the agent types. */
export function buildAgentActionScript(visual: AgentActionVisual, accent: string): string {
  const payload = JSON.stringify({ ...visual, accent })
  return `(() => {
    const v = ${payload};
    let layer = document.getElementById('agent-actions');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'agent-actions';
      layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;overflow:hidden;';
      document.body.appendChild(layer);
    }
    let pointer = document.getElementById('agent-pointer');
    if (!pointer) {
      pointer = document.createElement('div');
      pointer.id = 'agent-pointer';
      pointer.style.cssText = 'position:absolute;width:18px;height:18px;transition:left 180ms ease-out,top 180ms ease-out;z-index:3;';
      pointer.innerHTML = '<svg width="18" height="18" viewBox="0 0 18 18"><path d="M2 1l13 7-6 1.5L6 16z" fill="' + v.accent + '" stroke="white" stroke-width="1.2"/></svg>';
      layer.appendChild(pointer);
    }
    pointer.style.left = v.point.x + 'px';
    pointer.style.top = v.point.y + 'px';
    let outline = document.getElementById('agent-target');
    if (v.box) {
      if (!outline) {
        outline = document.createElement('div');
        outline.id = 'agent-target';
        outline.style.cssText = 'position:absolute;border-radius:4px;z-index:1;';
        layer.appendChild(outline);
      }
      outline.style.border = '2px solid ' + v.accent;
      outline.style.left = (v.box.x - 2) + 'px';
      outline.style.top = (v.box.y - 2) + 'px';
      outline.style.width = (v.box.width + 4) + 'px';
      outline.style.height = (v.box.height + 4) + 'px';
      outline.style.display = 'block';
    } else if (outline) {
      outline.style.display = 'none';
    }
    if (v.click) {
      const ripple = document.createElement('div');
      ripple.className = 'agent-ripple';
      ripple.style.cssText = 'position:absolute;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;z-index:2;opacity:0.7;transition:transform 400ms ease-out,opacity 400ms ease-out;';
      ripple.style.left = v.point.x + 'px';
      ripple.style.top = v.point.y + 'px';
      ripple.style.background = v.accent;
      layer.appendChild(ripple);
      requestAnimationFrame(() => { ripple.style.transform = 'scale(4)'; ripple.style.opacity = '0'; });
      setTimeout(() => ripple.remove(), 450);
    }
    return true;
  })()`
}

/** Remove the pointer and outline (agent control ended, or the setting was turned off). */
export const CLEAR_AGENT_ACTIONS_SCRIPT = `(() => { document.getElementById('agent-actions')?.remove(); return true })()`

/**
 * Draw an agent action on the overlay and pause briefly, when Settings > Browser > "Show what the
 * agent does in the browser" is on and the agent is in control. Returns whether it was drawn.
 */
export async function showAgentAction(this: BrowserPaneManager, instance: BrowserInstance, visual: AgentActionVisual): Promise<boolean> {
  const { getBrowserSettings } = await import('@nexgile/shared/config/storage')
  const { SHOW_ACTIONS_PAUSE_MS } = await import('@nexgile/shared/config/browser-settings')
  if (!getBrowserSettings().showActions) return false
  if (!instance.agentControl?.active || !instance.nativeOverlayReady) return false
  const overlayWc = instance.nativeOverlayView.webContents
  if (overlayWc.isDestroyed()) return false
  try {
    await overlayWc.executeJavaScript(buildAgentActionScript(visual, this.getResolvedAccentColor()))
  } catch {
    return false
  }
  instance.lastActionVisual = { ...visual, at: Date.now() }
  await new Promise(resolve => setTimeout(resolve, SHOW_ACTIONS_PAUSE_MS))
  return true
}
