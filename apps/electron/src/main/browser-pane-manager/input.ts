/**
 * Page input for the browser tools: clicks, drag, typing, clipboard, form fill and select.
 *
 * Part of BrowserPaneManager, split out of browser-pane-manager.ts (issue #90). Functions that take
 * `this: BrowserPaneManager` are the bodies of BrowserPaneManager methods; the class delegates to them.
 */

import type { BrowserClickResult, BrowserTypeResult } from '@nexgile/server-core/handlers'
import { DEFAULT_WAIT_TIMEOUT_MS } from './constants'
import type { BrowserPaneManager } from '../browser-pane-manager'
import type { BrowserInstance } from './types'

/**
 * "Show what the agent does in the browser" (BRW-01): point at and outline the element before the
 * agent acts on it. A failure to measure it never stops the action.
 */
async function showTarget(manager: BrowserPaneManager, instance: BrowserInstance, ref: string, click: boolean): Promise<void> {
  if (!instance.agentControl?.active) return
  try {
    const { getBrowserSettings } = await import('@nexgile/shared/config/storage')
    if (!getBrowserSettings().showActions) return
    const geometry = await instance.cdp.getElementGeometry(ref)
    await manager.showAgentAction(instance, { point: geometry.clickPoint, box: geometry.box, click })
  } catch {
    // the action reports its own error
  }
}

/** How long the page's view must keep its size before the agent clicks at a point in it. */
export const STEADY_PAGE_MS = 300
/** The longest an agent's pointer input waits for that. */
export const STEADY_PAGE_MAX_WAIT_MS = 1_500

/**
 * Wait until the page's view has kept its size and place for STEADY_PAGE_MS (at most
 * STEADY_PAGE_MAX_WAIT_MS). Chromium drops mouse and touch input that reaches a page while it
 * takes a new size: the agent's first click after the Browser panel opened, or after a card or
 * bar changed the page's height, did nothing and still reported "Clicked".
 */
export async function waitForSteadyPage(instance: BrowserInstance, now: () => number = Date.now): Promise<void> {
  const deadline = now() + STEADY_PAGE_MAX_WAIT_MS
  for (;;) {
    const changedAt = instance.pageBoundsChangedAt
    const left = changedAt === undefined ? 0 : changedAt + STEADY_PAGE_MS - now()
    if (left <= 0 || now() >= deadline) return
    await new Promise(resolve => setTimeout(resolve, Math.min(left, Math.max(1, deadline - now()))))
  }
}

export async function clickAtCoordinates(this: BrowserPaneManager, id: string, x: number, y: number): Promise<void> {
  const instance = this.requireAliveInstance(id)

  try {
    await waitForSteadyPage(instance)
    await this.showAgentAction(instance, { point: { x, y }, click: true })
    await instance.cdp.clickAtCoordinates(x, y, { beforeRetry: () => waitForSteadyPage(instance) })
    instance.lastAction = {
      tool: 'browser_click_at',
      status: 'succeeded',
      timestamp: Date.now(),
    }
  } catch (error) {
    instance.lastAction = {
      tool: 'browser_click_at',
      status: 'failed',
      timestamp: Date.now(),
    }
    throw error
  }
}

export async function drag(this: BrowserPaneManager, id: string, x1: number, y1: number, x2: number, y2: number): Promise<void> {
  const instance = this.requireAliveInstance(id)

  try {
    await waitForSteadyPage(instance)
    await this.showAgentAction(instance, { point: { x: x1, y: y1 } })
    await instance.cdp.drag(x1, y1, x2, y2)
    await this.showAgentAction(instance, { point: { x: x2, y: y2 } })
    instance.lastAction = {
      tool: 'browser_drag',
      status: 'succeeded',
      timestamp: Date.now(),
    }
  } catch (error) {
    instance.lastAction = {
      tool: 'browser_drag',
      status: 'failed',
      timestamp: Date.now(),
    }
    throw error
  }
}

export async function typeText(this: BrowserPaneManager, id: string, text: string): Promise<BrowserTypeResult> {
  const instance = this.requireAliveInstance(id)

  try {
    // A test account's name (BRW-12) types its value; the agent never sees it
    const { text: typed, account } = await this.resolveTypedText(instance, text)
    await instance.cdp.typeText(typed)
    instance.lastAction = {
      tool: 'browser_type',
      status: 'succeeded',
      timestamp: Date.now(),
    }
    return account ? { account } : {}
  } catch (error) {
    instance.lastAction = {
      tool: 'browser_type',
      status: 'failed',
      timestamp: Date.now(),
    }
    throw error
  }
}

export async function clickElement(
  this: BrowserPaneManager,
  id: string,
  ref: string,
  options?: { waitFor?: 'none' | 'navigation' | 'network-idle'; timeoutMs?: number },
): Promise<BrowserClickResult> {
  const instance = this.requireAliveInstance(id)
  // window.open runs inside the click handler, so popups it opens (or that were refused) are recorded by the time the click returns.
  const popupMark = this.popupEventSeq

  try {
    await waitForSteadyPage(instance)
    await showTarget(this, instance, ref, true)
    const { via, note, point: _point, ...geometry } = await instance.cdp.clickElement(ref)
    instance.lastAction = {
      tool: 'browser_click',
      ref,
      status: 'succeeded',
      geometry,
      timestamp: Date.now(),
    }

    const waitFor = options?.waitFor ?? 'none'
    if (waitFor === 'navigation') {
      const timeoutMs = Math.max(100, options?.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS)
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          cleanup()
          reject(new Error(
            `Click navigation wait timed out after ${timeoutMs}ms (no navigation event observed). `
            + `Tip: retry with "click ${ref}" (no navigation wait), then use "wait url <pattern>" or "wait network-idle".`
          ))
        }, timeoutMs)

        const onNav = () => {
          cleanup()
          resolve()
        }

        const cleanup = () => {
          clearTimeout(timer)
          instance.pageView.webContents.removeListener('did-navigate', onNav)
          instance.pageView.webContents.removeListener('did-navigate-in-page', onNav)
        }

        instance.pageView.webContents.once('did-navigate', onNav)
        instance.pageView.webContents.once('did-navigate-in-page', onNav)
      })
    } else if (waitFor === 'network-idle') {
      await this.waitFor(id, { kind: 'network-idle', timeoutMs: options?.timeoutMs })
    }
    const popup = this.describePopupEvents(instance, popupMark)
    return { via, ...(note ? { note } : {}), ...(popup ? { popup } : {}) }
  } catch (error) {
    instance.lastAction = {
      tool: 'browser_click',
      ref,
      status: 'failed',
      timestamp: Date.now(),
    }
    throw error
  }
}

export async function fillElement(this: BrowserPaneManager, id: string, ref: string, value: string): Promise<BrowserTypeResult> {
  const instance = this.requireAliveInstance(id)

  try {
    await showTarget(this, instance, ref, false)
    const { text, account } = await this.resolveTypedText(instance, value)
    const { maxLength, ...geometry } = await instance.cdp.fillElement(ref, text)
    instance.lastAction = {
      tool: 'browser_fill',
      ref,
      status: 'succeeded',
      geometry,
      timestamp: Date.now(),
    }
    return { ...(account ? { account } : {}), ...(maxLength === undefined ? {} : { maxLength }) }
  } catch (error) {
    instance.lastAction = {
      tool: 'browser_fill',
      ref,
      status: 'failed',
      timestamp: Date.now(),
    }
    throw error
  }
}

export async function selectOption(this: BrowserPaneManager, id: string, ref: string, value: string): Promise<void> {
  const instance = this.requireAliveInstance(id)

  try {
    await showTarget(this, instance, ref, false)
    const geometry = await instance.cdp.selectOption(ref, value)
    instance.lastAction = {
      tool: 'browser_select',
      ref,
      status: 'succeeded',
      geometry,
      timestamp: Date.now(),
    }
  } catch (error) {
    instance.lastAction = {
      tool: 'browser_select',
      ref,
      status: 'failed',
      timestamp: Date.now(),
    }
    throw error
  }
}
