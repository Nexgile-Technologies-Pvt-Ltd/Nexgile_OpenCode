/**
 * Preload of the built-in browser's pages (BRW-11): the page's dialogs, file fields and native
 * pickers become cards in the Browser panel.
 *
 * - `alert`, `confirm`, `prompt` and `print` are replaced in the page's own world (before its
 *   scripts run). A dialog asks the main process synchronously, so the page waits for the answer
 *   exactly as it waits for the browser's own dialog; the main process answers when the agent
 *   (`browser_handle_dialog`) or the user (the card) does. Where the panel does not show the page
 *   (the user browses in a window of its own), the main process answers `null` and the browser's
 *   own dialog runs.
 * - A click on a file field, a mouse press on a select, a click on a date, week, month, time,
 *   date-and-time or colour field, and `showPicker()`, open a card instead of the browser's picker.
 *   The answer comes back over `browser-page:set-field` (files are set by the main process).
 *
 * - A saved sign-in's site storage (BRW-12) is put in before the page's scripts run.
 *
 * Runs in the main frame only, in an isolated world; the page sees none of it but the replaced
 * functions. Channel names match `browser-pane-manager/page-cards.ts`.
 */

import { contextBridge, ipcRenderer } from 'electron'

const CHANNELS = {
  DIALOG: 'browser-page:dialog',
  PRINT: 'browser-page:print',
  FILE_CHOOSER: 'browser-page:file-chooser',
  FIELD_PICKER: 'browser-page:field-picker',
  SET_FIELD: 'browser-page:set-field',
  CARD_CLOSED: 'browser-page:card-closed',
} as const

/** Marks the file field a card is for, so the main process can set its files (DOM.setFileInputFiles). */
const FILE_MARKER = 'data-nexgile-file-chooser'
const PICKER_EVENT = 'nexgile-show-picker'
const MAX_OPTIONS = 500
const MAX_LABEL = 200

type DialogAnswer = { accept: boolean; text?: string } | null

const PICKER_TYPES = new Set(['date', 'week', 'month', 'time', 'datetime-local', 'color'])

let nextId = 0
const pending = new Map<string, HTMLInputElement | HTMLSelectElement>()
/** The field whose picker card is open: the card goes when the person goes on elsewhere in the page, as the browser's own picker does. */
let openPicker: { id: string; el: Element } | null = null

// A saved sign-in's site storage (BRW-12) goes in before the page's own scripts read it
try {
  if (/^https?:$/.test(location.protocol)) {
    const items = ipcRenderer.sendSync('browser-page:restore-storage', { origin: location.origin }) as Record<string, string> | null
    if (items) for (const [key, value] of Object.entries(items)) window.localStorage.setItem(key, String(value))
  }
} catch {
  // storage refused (opaque origin) or no answer: the page starts as it would
}

function ask(kind: string, message: unknown, defaultValue?: unknown): DialogAnswer {
  try {
    return ipcRenderer.sendSync(CHANNELS.DIALOG, {
      kind,
      message: message == null ? '' : String(message),
      defaultValue: defaultValue == null ? undefined : String(defaultValue),
      origin: location.origin,
    }) as DialogAnswer
  } catch {
    return null
  }
}

function askPrint(): boolean {
  try {
    return ipcRenderer.sendSync(CHANNELS.PRINT, { origin: location.origin, title: document.title }) === true
  } catch {
    return false
  }
}

// The page's world: its dialogs and pickers ask us first. `null` means "let the browser do it".
contextBridge.executeInMainWorld({
  func: (askDialog: typeof ask, askPrintCard: typeof askPrint, pickerEvent: string) => {
    const nativeAlert = window.alert
    const nativeConfirm = window.confirm
    const nativePrompt = window.prompt
    const nativePrint = window.print
    window.alert = function alert(message?: unknown) {
      const answer = askDialog('alert', message)
      if (answer === null) return nativeAlert.call(window, message as string)
    }
    window.confirm = function confirm(message?: unknown) {
      const answer = askDialog('confirm', message)
      if (answer === null) return nativeConfirm.call(window, message as string)
      return !!answer.accept
    }
    window.prompt = function prompt(message?: unknown, defaultValue?: unknown) {
      const answer = askDialog('prompt', message, defaultValue ?? '')
      if (answer === null) return nativePrompt.call(window, message as string, defaultValue as string)
      return answer.accept ? String(answer.text ?? '') : null
    }
    window.print = function print() {
      if (!askPrintCard()) nativePrint.call(window)
    }
    for (const proto of [HTMLInputElement.prototype, HTMLSelectElement.prototype] as Array<{ showPicker?: () => void }>) {
      const native = proto.showPicker
      if (typeof native !== 'function') continue
      proto.showPicker = function showPicker(this: HTMLElement) {
        // The isolated world's listener opens a card and cancels the event; otherwise the browser's picker
        const event = new CustomEvent(pickerEvent, { cancelable: true })
        if (this.dispatchEvent(event)) return native.call(this)
      }
    }
  },
  args: [ask, askPrint, PICKER_EVENT],
})

function clip(text: string | null | undefined, max = MAX_LABEL): string | undefined {
  const value = (text ?? '').replace(/\s+/g, ' ').trim()
  if (!value) return undefined
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

/** The field's name as a person reads it: its label, aria-label, title, placeholder or name. */
function labelOf(el: HTMLInputElement | HTMLSelectElement): string | undefined {
  const labelled = el.getAttribute('aria-labelledby')
  if (labelled) {
    const text = labelled.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? '').join(' ')
    if (clip(text)) return clip(text)
  }
  const fromLabel = el.labels && el.labels.length > 0 ? el.labels[0]!.textContent : null
  return clip(fromLabel) ?? clip(el.getAttribute('aria-label')) ?? clip(el.getAttribute('title'))
    ?? clip(el.getAttribute('placeholder')) ?? clip(el.getAttribute('name'))
}

function isFileInput(el: EventTarget | null): el is HTMLInputElement {
  return el instanceof HTMLInputElement && el.type === 'file'
}

function isPickerInput(el: EventTarget | null): el is HTMLInputElement {
  return el instanceof HTMLInputElement && PICKER_TYPES.has(el.type)
}

function isPopupSelect(el: EventTarget | null): el is HTMLSelectElement {
  return el instanceof HTMLSelectElement && !el.multiple && el.size <= 1
}

function openFileChooser(input: HTMLInputElement): boolean {
  if (input.disabled) return false
  const id = `file-${++nextId}`
  input.setAttribute(FILE_MARKER, id)
  const accept = (input.accept || '').split(',').map(s => s.trim()).filter(Boolean)
  const opened = ipcRenderer.sendSync(CHANNELS.FILE_CHOOSER, {
    id,
    origin: location.origin,
    label: labelOf(input),
    accept,
    multiple: input.multiple,
    directory: input.hasAttribute('webkitdirectory'),
    current: Array.from(input.files ?? []).map(f => f.name),
  }) === true
  if (!opened) {
    input.removeAttribute(FILE_MARKER)
    return false
  }
  pending.set(id, input)
  return true
}

function openFieldPicker(el: HTMLInputElement | HTMLSelectElement): boolean {
  if (el.disabled || (el instanceof HTMLInputElement && el.readOnly)) return false
  const id = `field-${++nextId}`
  let descriptor: Record<string, unknown>
  if (el instanceof HTMLSelectElement) {
    const all = Array.from(el.options)
    descriptor = {
      kind: 'select',
      value: el.value,
      multiple: el.multiple,
      optionCount: all.length,
      options: all.slice(0, MAX_OPTIONS).map(option => ({
        value: option.value,
        label: clip(option.label || option.textContent, 300) ?? '',
        disabled: option.disabled || (option.parentElement instanceof HTMLOptGroupElement && option.parentElement.disabled) || undefined,
        selected: option.selected || undefined,
        group: option.parentElement instanceof HTMLOptGroupElement ? clip(option.parentElement.label) : undefined,
      })),
    }
  } else {
    descriptor = {
      kind: el.type,
      value: el.value,
      min: el.min || undefined,
      max: el.max || undefined,
      step: el.step || undefined,
      clearable: el.type !== 'color' && !el.required,
    }
  }
  const opened = ipcRenderer.sendSync(CHANNELS.FIELD_PICKER, { id, origin: location.origin, label: labelOf(el), ...descriptor }) === true
  if (opened) {
    pending.set(id, el)
    openPicker = { id, el }
  }
  return opened
}

function goOn(event: Event): void {
  if (!openPicker || !event.isTrusted || !(event.target instanceof Element)) return
  // Escape anywhere closes it. In the field itself: only a select in which the keyboard chose; a date typed by hand
  // leaves its calendar open
  const chose = event.type === 'input' && event.target instanceof HTMLSelectElement
  if (event instanceof KeyboardEvent ? event.key !== 'Escape' : event.target === openPicker.el && !chose) return
  const { id } = openPicker
  openPicker = null
  if (pending.delete(id)) ipcRenderer.sendSync(CHANNELS.FIELD_PICKER, { id, left: true })
}
window.addEventListener('mousedown', goOn, true)
window.addEventListener('focusin', goOn, true)
window.addEventListener('input', goOn, true)
window.addEventListener('keydown', goOn, true)

function fire(el: Element, type: string): void {
  el.dispatchEvent(new Event(type, { bubbles: true }))
}

window.addEventListener('click', (event) => {
  const target = event.target
  if (isFileInput(target)) {
    if (openFileChooser(target)) event.preventDefault()
  } else if (isPickerInput(target)) {
    if (openFieldPicker(target)) event.preventDefault()
  }
}, true)

window.addEventListener('mousedown', (event) => {
  const target = event.target
  if (event.button !== 0 || !isPopupSelect(target)) return
  if (openFieldPicker(target)) {
    event.preventDefault()
    target.focus()
  }
}, true)

window.addEventListener('keydown', (event) => {
  const target = event.target
  if (!isPopupSelect(target)) return
  const opens = event.key === 'F4' || ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && event.altKey) || event.key === ' '
  if (opens && openFieldPicker(target)) event.preventDefault()
}, true)

window.addEventListener(PICKER_EVENT, (event) => {
  const target = event.target
  if (isFileInput(target) ? openFileChooser(target) : (isPickerInput(target) || target instanceof HTMLSelectElement) && openFieldPicker(target as HTMLInputElement | HTMLSelectElement)) {
    event.preventDefault()
  }
}, true)

// The answer to a field picker: set the value as the browser's picker would, with its events
ipcRenderer.on(CHANNELS.SET_FIELD, (_event, payload: { id: string; value: string | string[] | null }) => {
  const el = pending.get(payload.id)
  pending.delete(payload.id)
  if (!el || !el.isConnected || payload.value === null) return
  if (el instanceof HTMLSelectElement) {
    const values = Array.isArray(payload.value) ? payload.value : [payload.value]
    if (el.multiple) {
      for (const option of Array.from(el.options)) option.selected = values.includes(option.value)
    } else {
      el.value = values[0] ?? ''
    }
  } else {
    el.value = Array.isArray(payload.value) ? (payload.value[0] ?? '') : payload.value
  }
  fire(el, 'input')
  fire(el, 'change')
})

// A card closed: drop what it held. A cancelled file chooser tells the page, as Chrome does.
ipcRenderer.on(CHANNELS.CARD_CLOSED, (_event, payload: { id: string; cancelled?: boolean }) => {
  const el = pending.get(payload.id)
  pending.delete(payload.id)
  const marked = document.querySelector(`[${FILE_MARKER}="${CSS.escape(payload.id)}"]`)
  marked?.removeAttribute(FILE_MARKER)
  if (payload.cancelled && el && isFileInput(el)) el.dispatchEvent(new Event('cancel', { bubbles: true }))
})
