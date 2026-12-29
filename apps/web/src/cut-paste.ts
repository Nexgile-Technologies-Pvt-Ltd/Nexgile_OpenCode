/**
 * Pasted text that does not fit. A field with `maxLength` takes what fits of a pasted text and drops the rest without a
 * word: somebody pastes three pages, sends them, and nobody reads the end. Here the page says how much was left out,
 * right under the field. One listener for every field of the web app; a field that handles the paste by itself (files,
 * a link) is left alone.
 */
import { oneLine, oneLineField } from './one-line-paste'

type Field = HTMLInputElement | HTMLTextAreaElement

/** How many characters of `pasted` the browser leaves out: counted as `maxLength` counts, a line break as one. */
export function charactersCut(field: Pick<Field, 'value' | 'maxLength' | 'selectionStart' | 'selectionEnd'>, pasted: string): number {
  if (field.maxLength < 0) return 0
  const replaced = (field.selectionEnd ?? 0) - (field.selectionStart ?? 0)
  const room = Math.max(0, field.maxLength - (field.value.length - replaced))
  return Math.max(0, pasted.replace(/\r\n/g, '\n').length - room)
}

const GAP = 6
const EDGE = 8
/** Long enough to read it twice; the next change of the text takes it away sooner. */
const SHOWN_MS = 20_000

export function installCutPasteNotice(words: (cut: number, max: number) => string): () => void {
  let shown: { field: Field; notice: HTMLElement; timer: ReturnType<typeof setTimeout> } | null = null

  function hide() {
    if (!shown) return
    clearTimeout(shown.timer)
    shown.notice.remove()
    shown = null
  }
  function place() {
    if (!shown) return
    if (!shown.field.isConnected) return hide()
    const field = shown.field.getBoundingClientRect()
    const own = shown.notice.getBoundingClientRect()
    shown.notice.style.top = `${Math.max(EDGE, Math.min(field.bottom + GAP, window.innerHeight - own.height - EDGE))}px`
    shown.notice.style.left = `${Math.max(EDGE, Math.min(field.left, window.innerWidth - own.width - EDGE))}px`
  }
  function show(field: Field, text: string) {
    hide()
    const notice = document.createElement('div')
    // Read out at once, and above an open dialog
    notice.setAttribute('role', 'alert')
    notice.setAttribute('popover', 'manual')
    notice.dataset.cutPaste = ''
    notice.dir = 'auto'
    notice.className = 'm-0 max-w-[min(24rem,calc(100vw-1rem))] rounded-md border border-border bg-background px-3 py-2 text-label text-foreground shadow-elev-2'
    notice.style.position = 'fixed'
    notice.style.inset = 'auto'
    notice.textContent = text
    // What stands outside an open dialog is hidden from a screen reader
    ;(field.closest('dialog') ?? document.body).append(notice)
    notice.showPopover?.()
    shown = { field, notice, timer: setTimeout(hide, SHOWN_MS) }
    place()
  }

  function pasted(event: ClipboardEvent) {
    const field = event.target
    if (event.defaultPrevented || !(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return
    if (field.readOnly || field.disabled) return
    const text = event.clipboardData?.getData('text/plain') ?? ''
    const cut = charactersCut(field, oneLineField(event) ? oneLine(text) : text)
    // The paste itself changes the field after this event, so the notice comes after it
    if (cut > 0) setTimeout(() => field.isConnected && show(field, words(cut, field.maxLength)))
  }
  function changed(event: Event) {
    if (event.target === shown?.field) hide()
  }

  document.addEventListener('paste', pasted)
  document.addEventListener('input', changed, true)
  document.addEventListener('focusout', changed, true)
  window.addEventListener('scroll', place, true)
  window.addEventListener('resize', place)
  return () => {
    hide()
    document.removeEventListener('paste', pasted)
    document.removeEventListener('input', changed, true)
    document.removeEventListener('focusout', changed, true)
    window.removeEventListener('scroll', place, true)
    window.removeEventListener('resize', place)
  }
}
