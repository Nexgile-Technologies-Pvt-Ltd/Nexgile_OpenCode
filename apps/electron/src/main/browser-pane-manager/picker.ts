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
import { mainLog } from '../logger'
import type { BrowserPaneManager } from '../browser-pane-manager'

/** The world the picker runs in; separate from the page's scripts and from the workflow recorder (1076). */
export const PICKER_WORLD_ID = 1077

/** Describes an element: a selector that finds it, its tag, its words (a field's label, never its value), its box. */
export const DESCRIBE_ELEMENT_SOURCE = `
  const clean = (text, max) => String(text || '').replace(/\\s+/g, ' ').trim().slice(0, max)
  const esc = (value) => (window.CSS && CSS.escape) ? CSS.escape(value) : String(value).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&')
  const unique = (selector) => { try { return document.querySelectorAll(selector).length === 1 } catch { return false } }
  const quoted = (value) => '"' + String(value).replace(/\\\\/g, '\\\\\\\\').replace(/"/g, '\\\\"') + '"'
  const selectorOf = (el) => {
    const tag = el.tagName.toLowerCase()
    if (el.id && unique('#' + esc(el.id))) return '#' + esc(el.id)
    for (const attr of ['data-testid', 'data-test', 'data-cy', 'name', 'aria-label']) {
      const value = el.getAttribute(attr)
      if (value && value.length <= 120) {
        const selector = tag + '[' + attr + '=' + quoted(value) + ']'
        if (unique(selector)) return selector
      }
    }
    const parts = []
    let node = el
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      if (node !== el && node.id && unique('#' + esc(node.id))) { parts.unshift('#' + esc(node.id)); break }
      let part = node.tagName.toLowerCase()
      const parent = node.parentElement
      if (parent) {
        const same = Array.from(parent.children).filter(child => child.tagName === node.tagName)
        if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(node) + 1) + ')'
      }
      parts.unshift(part)
      if (unique(parts.join(' > '))) break
      node = parent
    }
    return parts.join(' > ')
  }
  const wordsOf = (el) => {
    const tag = el.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      const label = el.labels && el.labels.length ? Array.from(el.labels).map(l => l.textContent).join(' ') : ''
      return clean(el.getAttribute('aria-label') || label || el.getAttribute('placeholder') || el.getAttribute('name'), 300)
    }
    return clean(el.innerText || el.textContent || el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('title'), 300)
  }
  const describe = (el) => {
    const r = el.getBoundingClientRect()
    return {
      selector: selectorOf(el).slice(0, 300),
      tagName: el.tagName.toLowerCase(),
      text: wordsOf(el) || undefined,
      rect: { x: r.left, y: r.top, width: r.width, height: r.height },
    }
  }
`

/**
 * The picker: resolves with the element the user clicks (described), or null when cancelled.
 * A second picker cancels the first.
 */
export const PICKER_SCRIPT = `(() => new Promise((resolve) => {
  ${DESCRIBE_ELEMENT_SOURCE}
  if (window.__nexgilePicker) window.__nexgilePicker.cancel()
  const host = document.createElement('div')
  host.setAttribute('data-nexgile-picker', '')
  host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647'
  const shadow = host.attachShadow({ mode: 'closed' })
  const box = document.createElement('div')
  box.style.cssText = 'position:fixed;display:none;box-sizing:border-box;border:2px solid #3b82f6;background:rgba(59,130,246,0.12);border-radius:2px;pointer-events:none'
  const label = document.createElement('div')
  label.style.cssText = 'position:absolute;left:-2px;bottom:100%;margin-bottom:2px;max-width:420px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;background:#3b82f6;color:#fff;font:12px/18px system-ui,sans-serif;padding:0 6px;border-radius:3px'
  box.appendChild(label)
  shadow.appendChild(box)
  ;(document.body || document.documentElement).appendChild(host)
  const previousCursor = document.documentElement.style.cursor
  document.documentElement.style.cursor = 'crosshair'
  let current = null
  const show = (el) => {
    current = el
    if (!el) { box.style.display = 'none'; return }
    const r = el.getBoundingClientRect()
    box.style.display = 'block'
    box.style.left = r.left + 'px'; box.style.top = r.top + 'px'
    box.style.width = Math.max(r.width, 2) + 'px'; box.style.height = Math.max(r.height, 2) + 'px'
    label.textContent = describe(el).selector
    if (r.top < 22) { label.style.bottom = 'auto'; label.style.top = '0'; label.style.marginBottom = '0' } else { label.style.top = 'auto'; label.style.bottom = '100%'; label.style.marginBottom = '2px' }
  }
  const at = (event) => {
    const el = document.elementFromPoint(event.clientX, event.clientY)
    return el && el !== host ? el : null
  }
  const swallow = (event) => { if (!event.isTrusted) return; event.preventDefault(); event.stopImmediatePropagation() }
  const onMove = (event) => { if (event.isTrusted) show(at(event)) }
  const onClick = (event) => {
    if (!event.isTrusted) return
    swallow(event)
    const el = at(event) || current
    finish(el ? describe(el) : null)
  }
  const onKey = (event) => { if (event.isTrusted && event.key === 'Escape') { swallow(event); finish(null) } }
  const swallowed = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'dblclick', 'contextmenu', 'auxclick']
  const finish = (value) => {
    window.removeEventListener('mousemove', onMove, true)
    window.removeEventListener('click', onClick, true)
    window.removeEventListener('keydown', onKey, true)
    for (const type of swallowed) window.removeEventListener(type, swallow, true)
    host.remove()
    document.documentElement.style.cursor = previousCursor
    if (window.__nexgilePicker === picker) window.__nexgilePicker = null
    resolve(value)
  }
  const picker = { cancel: () => finish(null) }
  window.__nexgilePicker = picker
  window.addEventListener('mousemove', onMove, true)
  window.addEventListener('click', onClick, true)
  window.addEventListener('keydown', onKey, true)
  for (const type of swallowed) window.addEventListener(type, swallow, true)
}))()`

export const CANCEL_PICKER_SCRIPT = 'window.__nexgilePicker ? (window.__nexgilePicker.cancel(), true) : false'

/** The element at a point given as fractions of the viewport, described; null when there is none. */
export function elementAtScript(x: number, y: number): string {
  return `(() => {
  ${DESCRIBE_ELEMENT_SOURCE}
  const el = document.elementFromPoint(${JSON.stringify(x)} * window.innerWidth, ${JSON.stringify(y)} * window.innerHeight)
  return el && el !== document.documentElement && el !== document.body ? describe(el) : null
})()`
}

function isDescribed(value: unknown): value is BrowserPickedElement {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return typeof v.selector === 'string' && v.selector.length > 0 && typeof v.tagName === 'string'
}

/** Keep only the fields the chat shows, clamped: the page wrote them. */
function checkedElement(value: BrowserPickedElement): BrowserPickedElement {
  const rect = value.rect
  const finite = (n: unknown) => typeof n === 'number' && Number.isFinite(n)
  return {
    selector: value.selector.slice(0, 300),
    tagName: value.tagName.slice(0, 64),
    ...(typeof value.text === 'string' && value.text ? { text: value.text.slice(0, 300) } : {}),
    ...(rect && finite(rect.x) && finite(rect.y) && finite(rect.width) && finite(rect.height)
      ? { rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } }
      : {}),
  }
}

/** The part of an element's box inside the viewport, in whole CSS pixels; null when none of it shows. */
export function visibleCrop(rect: { x: number; y: number; width: number; height: number }, viewport: { width: number; height: number }): { x: number; y: number; width: number; height: number } | null {
  const left = Math.max(0, Math.floor(rect.x))
  const top = Math.max(0, Math.floor(rect.y))
  const right = Math.min(viewport.width, Math.ceil(rect.x + rect.width))
  const bottom = Math.min(viewport.height, Math.ceil(rect.y + rect.height))
  if (right - left < 2 || bottom - top < 2) return null
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/**
 * Select an element: the picker runs until the user clicks an element (its description and a
 * picture cropped to it come back) or cancels (null). Rejects when the page cannot run it.
 */
export async function pickElement(this: BrowserPaneManager, id: string): Promise<BrowserPickResult | null> {
  const instance = this.requireAliveInstance(id)
  const contents = instance.pageView.webContents
  mainLog.info(`[browser-pane] picker started id=${id}`)
  const picked = await contents.executeJavaScriptInIsolatedWorld(PICKER_WORLD_ID, [{ code: PICKER_SCRIPT }], true)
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
