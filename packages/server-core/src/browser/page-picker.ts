/**
 * The in-page scripts of the Browser panel's tools, shared by the desktop's browser (BRW-07, BRW-11)
 * and the cloud runner's headless Chromium (RUN-14 steps 6 and 7).
 *
 * - Select an element: `PICKER_SCRIPT` runs in an isolated world of the page (the page's own scripts
 *   cannot see or call it): an outline with the element's selector follows the pointer, a trusted
 *   click picks (the page never receives it) and Escape cancels. The pick is the script's own result,
 *   so a page cannot fake one. `elementAtScript` describes what is under a point, for Annotate.
 * - The cloud's page cards: `PAGE_CARDS_SCRIPT` runs before the page's own scripts (the desktop does
 *   the same in its page preload, `apps/electron/src/preload/browser-page.ts`). It replaces
 *   `window.print` and opens a card for a select, date, week, month, time, date-and-time or colour
 *   field instead of the browser's picker, which a picture of the page never shows. It reports
 *   through two page bindings; the answer comes back through `pageCardsSetFieldScript`.
 */

import type { BrowserPickedElement } from '@nexgile/shared/protocol'
import { PAGE_EDITS_SCRIPT } from './page-edits'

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
 * A second picker cancels the first. `isDeep` (SHW-5) also reaches into open shadow roots and into frames of the same
 * address, says of a frame of another site that it was meant, and hands the element to the script that changes the page by
 * hand (`PAGE_EDITS_SCRIPT`), which is there before it.
 */
const pickerScript = (isDeep: boolean): string => `(() => new Promise((resolve) => {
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
    const r = placed(el)
    box.style.display = 'block'
    box.style.left = r.left + 'px'; box.style.top = r.top + 'px'
    box.style.width = Math.max(r.width, 2) + 'px'; box.style.height = Math.max(r.height, 2) + 'px'
    label.textContent = describe(el).selector
    if (r.top < 22) { label.style.bottom = 'auto'; label.style.top = '0'; label.style.marginBottom = '0' } else { label.style.top = 'auto'; label.style.bottom = '100%'; label.style.marginBottom = '2px' }
  }
  const isDeep = ${isDeep}
  const at = (event) => {
    let el = isDeep ? event.composedPath().find((one) => one.nodeType === 1) : document.elementFromPoint(event.clientX, event.clientY)
    if (isDeep && el === host) {
      for (const cover of covers.values()) cover.style.display = 'none'
      el = document.elementFromPoint(event.clientX, event.clientY)
      for (const cover of covers.values()) cover.style.display = 'block'
    }
    return el && el !== host ? el : null
  }
  // A frame of another site keeps the pointer for itself: something clear lies over it while the picker is on
  const covers = new Map()
  let covering = 0
  const cover = () => {
    for (const frame of document.querySelectorAll('iframe, frame')) {
      let isOwn = false
      try { isOwn = !!frame.contentDocument } catch {}
      if (isOwn) continue
      if (!covers.has(frame)) {
        const one = document.createElement('div')
        one.style.cssText = 'position:fixed;display:block;pointer-events:auto;background:transparent'
        shadow.insertBefore(one, box)
        covers.set(frame, one)
      }
      const r = frame.getBoundingClientRect()
      const { style } = covers.get(frame)
      style.left = r.left + 'px'; style.top = r.top + 'px'; style.width = r.width + 'px'; style.height = r.height + 'px'
    }
    covering = requestAnimationFrame(cover)
  }
  if (isDeep) cover()
  const placed = (el) => {
    const r = el.getBoundingClientRect()
    let left = r.left
    let top = r.top
    for (let view = el.ownerDocument.defaultView; isDeep && view && view !== window && view.frameElement; view = view.parent) {
      const frame = view.frameElement
      const f = frame.getBoundingClientRect()
      left += f.left + frame.clientLeft
      top += f.top + frame.clientTop
    }
    return { left, top, width: r.width, height: r.height }
  }
  const windows = [window]
  const withFrames = (doc) => {
    for (const frame of doc.querySelectorAll('iframe, frame')) {
      try { if (frame.contentDocument && frame.contentWindow) { windows.push(frame.contentWindow); withFrames(frame.contentDocument) } } catch {}
    }
  }
  if (isDeep) withFrames(document)
  const swallow = (event) => { if (!event.isTrusted) return; event.preventDefault(); event.stopImmediatePropagation() }
  const onMove = (event) => { if (event.isTrusted) show(at(event)) }
  const onClick = (event) => {
    if (!event.isTrusted) return
    swallow(event)
    const el = at(event) || current
    if (isDeep) window.__nexgileEdits.take(el)
    finish(el ? describe(el) : null)
  }
  const onKey = (event) => { if (event.isTrusted && event.key === 'Escape') { swallow(event); finish(null) } }
  const swallowed = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'dblclick', 'contextmenu', 'auxclick']
  const finish = (value) => {
    for (const one of windows) {
      try {
        one.removeEventListener('mousemove', onMove, true)
        one.removeEventListener('click', onClick, true)
        one.removeEventListener('keydown', onKey, true)
        for (const type of swallowed) one.removeEventListener(type, swallow, true)
      } catch {}
    }
    cancelAnimationFrame(covering)
    host.remove()
    document.documentElement.style.cursor = previousCursor
    if (window.__nexgilePicker === picker) window.__nexgilePicker = null
    resolve(value)
  }
  const picker = { cancel: () => finish(null) }
  window.__nexgilePicker = picker
  for (const one of windows) {
    one.addEventListener('mousemove', onMove, true)
    one.addEventListener('click', onClick, true)
    one.addEventListener('keydown', onKey, true)
    for (const type of swallowed) one.addEventListener(type, swallow, true)
  }
}))()`
export const PICKER_SCRIPT = pickerScript(false)
export const DEEP_PICKER_SCRIPT = `(${PAGE_EDITS_SCRIPT}, ${pickerScript(true)})`

export const CANCEL_PICKER_SCRIPT = 'window.__nexgilePicker ? (window.__nexgilePicker.cancel(), true) : false'

/** The element at a point given as fractions of the viewport, described; null when there is none. */
export function elementAtScript(x: number, y: number): string {
  return `(() => {
  ${DESCRIBE_ELEMENT_SOURCE}
  const el = document.elementFromPoint(${JSON.stringify(x)} * window.innerWidth, ${JSON.stringify(y)} * window.innerHeight)
  return el && el !== document.documentElement && el !== document.body ? describe(el) : null
})()`
}

/** Whether a script's answer is a described element. */
export function isPickedElement(value: unknown): value is BrowserPickedElement {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return typeof v.selector === 'string' && v.selector.length > 0 && typeof v.tagName === 'string'
}

/** Keep only the fields the chat shows, clamped: the page wrote them. */
export function checkedPickedElement(value: BrowserPickedElement): BrowserPickedElement {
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

/** The page binding the cloud's field cards report through: `(payload) => void`. */
export const FIELD_PICKER_BINDING = '__nexgileFieldPicker'
/** The page binding `window.print()` reports through: `({ origin, title }) => void`. */
export const PRINT_BINDING = '__nexgilePrint'
/** Where the page's side of the field cards lives (not enumerable). */
const PAGE_CARDS_GLOBAL = '__nexgilePageCards'

/**
 * The cloud's page cards in the page (main frame only), as the desktop's page preload does them:
 * `print()` asks for a print card, and a field whose native picker would open asks for a field card
 * (`{ id, origin, label, kind, value, … }`, the preload's descriptor) and keeps the field until the
 * answer sets it with its `input` and `change` events. As a browser's own picker does, the card goes when the
 * person goes on elsewhere in the page, presses Escape there, or chooses in a select with the keyboard (`{ id, left: true }`): it stood
 * there with the old value until it was cancelled, and its answer would have gone over what was typed meanwhile. A date
 * typed by hand leaves its calendar open.
 */
export const PAGE_CARDS_SCRIPT = String.raw`(() => {
  if (window.top !== window || window.${PAGE_CARDS_GLOBAL}) return
  const MAX_OPTIONS = 500
  const MAX_LABEL = 200
  const PICKER_TYPES = new Set(['date', 'week', 'month', 'time', 'datetime-local', 'color'])
  const pending = new Map()
  let open = null
  let nextId = 0
  const clip = (text, max = MAX_LABEL) => {
    const value = String(text == null ? '' : text).replace(/\s+/g, ' ').trim()
    if (!value) return undefined
    return value.length > max ? value.slice(0, max - 1) + '…' : value
  }
  const labelOf = (el) => {
    const labelled = el.getAttribute('aria-labelledby')
    if (labelled) {
      const text = labelled.split(/\s+/).map(id => (document.getElementById(id) || {}).textContent || '').join(' ')
      if (clip(text)) return clip(text)
    }
    const fromLabel = el.labels && el.labels.length > 0 ? el.labels[0].textContent : null
    return clip(fromLabel) || clip(el.getAttribute('aria-label')) || clip(el.getAttribute('title')) || clip(el.getAttribute('placeholder')) || clip(el.getAttribute('name'))
  }
  const isPickerInput = (el) => el instanceof HTMLInputElement && PICKER_TYPES.has(el.type)
  const isPopupSelect = (el) => el instanceof HTMLSelectElement && !el.multiple && el.size <= 1
  const say = (name, payload) => { try { window[name](payload) } catch {} }
  const nativePrint = window.print
  window.print = function print() {
    if (typeof window.${PRINT_BINDING} !== 'function') return nativePrint.call(window)
    say('${PRINT_BINDING}', { origin: location.origin, title: document.title })
  }
  const openFieldPicker = (el) => {
    if (typeof window.${FIELD_PICKER_BINDING} !== 'function') return false
    if (el.disabled || (el instanceof HTMLInputElement && el.readOnly)) return false
    const id = 'field-' + (++nextId)
    let descriptor
    if (el instanceof HTMLSelectElement) {
      const all = Array.from(el.options)
      descriptor = {
        kind: 'select',
        value: el.value,
        multiple: el.multiple,
        optionCount: all.length,
        options: all.slice(0, MAX_OPTIONS).map(option => ({
          value: option.value,
          label: clip(option.label || option.textContent, 300) || '',
          disabled: option.disabled || (option.parentElement instanceof HTMLOptGroupElement && option.parentElement.disabled) || undefined,
          selected: option.selected || undefined,
          group: option.parentElement instanceof HTMLOptGroupElement ? clip(option.parentElement.label) : undefined,
        })),
      }
    } else {
      descriptor = { kind: el.type, value: el.value, min: el.min || undefined, max: el.max || undefined, step: el.step || undefined, clearable: el.type !== 'color' && !el.required }
    }
    pending.set(id, el)
    open = { id, el }
    say('${FIELD_PICKER_BINDING}', Object.assign({ id, origin: location.origin, label: labelOf(el) }, descriptor))
    return true
  }
  const goOn = (event) => {
    if (!open || !event.isTrusted || !(event.target instanceof Element)) return
    const chose = event.type === 'input' && event.target instanceof HTMLSelectElement
    if (event.type === 'keydown' ? event.key !== 'Escape' : event.target === open.el && !chose) return
    const id = open.id
    open = null
    if (pending.delete(id)) say('${FIELD_PICKER_BINDING}', { id, left: true })
  }
  window.addEventListener('mousedown', goOn, true)
  window.addEventListener('focusin', goOn, true)
  window.addEventListener('input', goOn, true)
  window.addEventListener('keydown', goOn, true)
  window.addEventListener('click', (event) => {
    if (isPickerInput(event.target) && openFieldPicker(event.target)) event.preventDefault()
  }, true)
  window.addEventListener('mousedown', (event) => {
    const target = event.target
    if (event.button !== 0 || !isPopupSelect(target)) return
    if (openFieldPicker(target)) { event.preventDefault(); target.focus() }
  }, true)
  window.addEventListener('keydown', (event) => {
    const target = event.target
    if (!isPopupSelect(target)) return
    const opens = event.key === 'F4' || ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && event.altKey) || event.key === ' '
    if (opens && openFieldPicker(target)) event.preventDefault()
  }, true)
  for (const proto of [HTMLInputElement.prototype, HTMLSelectElement.prototype]) {
    const native = proto.showPicker
    if (typeof native !== 'function') continue
    proto.showPicker = function showPicker() {
      if ((isPickerInput(this) || this instanceof HTMLSelectElement) && openFieldPicker(this)) return
      return native.call(this)
    }
  }
  const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }))
  Object.defineProperty(window, '${PAGE_CARDS_GLOBAL}', { enumerable: false, configurable: false, value: Object.freeze({
    set(id, value) {
      const el = pending.get(id)
      pending.delete(id)
      if (!el || !el.isConnected || value === null) return false
      if (el instanceof HTMLSelectElement) {
        const values = Array.isArray(value) ? value : [value]
        if (el.multiple) { for (const option of Array.from(el.options)) option.selected = values.includes(option.value) }
        else el.value = values[0] == null ? '' : values[0]
      } else {
        el.value = Array.isArray(value) ? (value[0] == null ? '' : value[0]) : value
      }
      fire(el, 'input')
      fire(el, 'change')
      return true
    },
    closed(id) { pending.delete(id) },
  }) })
})()`

/** Sets the answer of a field card on its field (in the page's main frame), with its events. */
export function pageCardsSetFieldScript(id: string, value: string | string[] | null): string {
  return `window.${PAGE_CARDS_GLOBAL} ? window.${PAGE_CARDS_GLOBAL}.set(${JSON.stringify(id)}, ${JSON.stringify(value)}) : false`
}

/** A field card closed without an answer: the page lets go of its field. */
export function pageCardsClosedScript(id: string): string {
  return `window.${PAGE_CARDS_GLOBAL} ? (window.${PAGE_CARDS_GLOBAL}.closed(${JSON.stringify(id)}), true) : false`
}
