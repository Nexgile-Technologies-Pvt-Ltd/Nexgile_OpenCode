/**
 * Select an element and Annotate (BRW-07): the Browser panel's two ways to send a part of the page
 * to the chat.
 *
 * Select an element runs a picker in an isolated world of the page (the page's own scripts cannot
 * see or call it): an outline with the element's selector follows the pointer, a click picks
 * (trusted clicks only; the page never receives it) and Escape cancels. The pick comes back as the
 * script's own result, so a page cannot fake one, with a picture cropped to the element.
 *
 * Annotate takes a picture of the page for the panel to draw on; `elementAt` looks up what is under
 * each mark when the page still shows that picture.
 *
 * Part of BrowserPaneManager. Functions that take `this: BrowserPaneManager` are the bodies of
 * BrowserPaneManager methods; the class delegates to them.
 */

import type { BrowserAnnotateCapture, BrowserPickResult, BrowserPickedElement } from '@nexgile/shared/protocol'
import {
  CANCEL_PICKER_SCRIPT,
  DEEP_PICKER_SCRIPT,
  PICKER_SCRIPT,
  checkedPickedElement as checkedElement,
  elementAtScript,
  isPickedElement as isDescribed,
  visibleCrop,
} from '@nexgile/server-core/browser/page-picker'
import { mainLog } from '../logger'
import type { BrowserPaneManager } from '../browser-pane-manager'

/** The world the picker runs in; separate from the page's scripts and from the workflow recorder (1076). */
export const PICKER_WORLD_ID = 1077

// The scripts are shared with the cloud browser (RUN-14): server-core `browser/page-picker.ts`
export { CANCEL_PICKER_SCRIPT, DESCRIBE_ELEMENT_SOURCE, PICKER_SCRIPT, elementAtScript, visibleCrop } from '@nexgile/server-core/browser/page-picker'

/**
 * Select an element: the picker runs until the user clicks an element (its description and a
 * picture cropped to it come back) or cancels (null). Rejects when the page cannot run it.
 */
export async function pickElement(this: BrowserPaneManager, id: string, options: { edit?: boolean } = {}): Promise<BrowserPickResult | null> {
  const instance = this.requireAliveInstance(id)
  const contents = instance.pageView.webContents
  mainLog.info(`[browser-pane] picker started id=${id}`)
  const picked = await contents.executeJavaScriptInIsolatedWorld(PICKER_WORLD_ID, [{ code: options.edit ? DEEP_PICKER_SCRIPT : PICKER_SCRIPT }], true)
  if (!isDescribed(picked)) return null
  const element = checkedElement(picked)
  const result: BrowserPickResult = { element, url: contents.getURL() }
  if (element.rect && !contents.isDestroyed()) {
    try {
      // The outline is gone; let the page paint once without it
      await new Promise(resolve => setTimeout(resolve, 60))
      const [width, height] = await contents.executeJavaScriptInIsolatedWorld(PICKER_WORLD_ID, [{ code: '[window.innerWidth, window.innerHeight]' }]) as [number, number]
      const crop = visibleCrop(element.rect, { width, height })
      if (crop) {
        const captured = await this.capturePageWithRecovery(instance, { mode: 'region', errorPrefix: 'region screenshot', rect: crop, format: 'png' })
        result.imageBase64 = captured.imageBuffer.toString('base64')
      }
    } catch (error) {
      mainLog.warn(`[browser-pane] picker crop failed id=${id}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  mainLog.info(`[browser-pane] picker picked id=${id} tag=${element.tagName}`)
  const look = options.edit && !contents.isDestroyed() ? await this.pageEditor(id).look('picked').catch(() => null) : null
  if (look) result.look = look
  return result
}

/** Stop a running picker; its pick resolves to null. */
export async function cancelPick(this: BrowserPaneManager, id: string): Promise<void> {
  const instance = this.instances.get(id)
  if (!instance || instance.pageView.webContents.isDestroyed()) return
  await instance.pageView.webContents.executeJavaScriptInIsolatedWorld(PICKER_WORLD_ID, [{ code: CANCEL_PICKER_SCRIPT }]).catch(() => false)
}

/** The element at a point of the page (fractions of the viewport), for an annotation mark. */
export async function elementAt(this: BrowserPaneManager, id: string, x: number, y: number): Promise<BrowserPickedElement | null> {
  const instance = this.requireAliveInstance(id)
  const fx = Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0
  const fy = Number.isFinite(y) ? Math.min(1, Math.max(0, y)) : 0
  const found = await instance.pageView.webContents.executeJavaScriptInIsolatedWorld(PICKER_WORLD_ID, [{ code: elementAtScript(fx, fy) }])
  return isDescribed(found) ? checkedElement(found) : null
}

/** A picture of the page as it is now, for Annotate. */
export async function captureForAnnotate(this: BrowserPaneManager, id: string): Promise<BrowserAnnotateCapture> {
  const instance = this.requireAliveInstance(id)
  const viewport = await instance.cdp.getViewportMetrics().catch(() => ({ dpr: 1 }))
  const captured = await this.capturePageWithRecovery(instance, { mode: 'raw', errorPrefix: 'screenshot', dpr: viewport.dpr, format: 'png' })
  const buffer = captured.imageBuffer
  // PNG header: width and height at bytes 16..24
  const width = buffer.length >= 24 ? buffer.readUInt32BE(16) : 0
  const height = buffer.length >= 24 ? buffer.readUInt32BE(20) : 0
  return { imageBase64: buffer.toString('base64'), width, height, url: instance.pageView.webContents.getURL() }
}
