import { useEffect, useRef, useState } from 'react'

/** Capture scroll on nested containers too. A wheel at the page boundary may not emit scroll. */
function onOutsideScroll<T extends HTMLElement>(current: (event: Event) => T | null, close: (menu: T) => void) {
  function dismiss(event: Event) {
    const menu = current(event)
    if (!menu || event.composedPath().includes(menu)) return
    close(menu)
  }
  const options = { capture: true, passive: true }
  document.addEventListener('wheel', dismiss, options)
  document.addEventListener('scroll', dismiss, options)
  return () => {
    document.removeEventListener('wheel', dismiss, true)
    document.removeEventListener('scroll', dismiss, true)
  }
}

export function useScrollableMenu() {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const scrolled = useRef(false)

  useEffect(() => {
    if (!open) return
    scrolled.current = false
    let stop: (() => void) | undefined
    // The browser tells about a scroll in the next frame. One made just before the menu opened (the page still moving
    // when the person pressed, or a tool that scrolled to the button first) is told after it, and must not close it.
    const frame = requestAnimationFrame(() => {
      stop = onOutsideScroll(() => panel.current, () => {
        scrolled.current = true
        setOpen(false)
      })
    })
    return () => {
      cancelAnimationFrame(frame)
      stop?.()
    }
  }, [open])

  function onCloseAutoFocus(event: Event) {
    if (!scrolled.current) return
    // Radix's default focus restoration can scroll the trigger back into view.
    event.preventDefault()
    trigger.current?.focus({ preventScroll: true })
  }
  /** The button opens and closes the menu itself. A menu still fading out would close again what a new press opened. */
  function onInteractOutside(event: Event) {
    if (event.target instanceof Node && trigger.current?.contains(event.target)) event.preventDefault()
  }
  return {
    root: { open, onOpenChange: setOpen, modal: false },
    trigger,
    content: { ref: panel, onCloseAutoFocus, onInteractOutside },
  }
}

// The computed appearance check below limits dismissal to fields styled by select.css,
// including those portalled into dialogs outside the shell.
const SELECT = 'select'

export function dismissSelectOnScroll() {
  if (!CSS.supports('selector(select:open)') || !CSS.supports('appearance: base-select')) return
  // A scroll from just before the list opened (the focus brought its field into view) may be told after it, in WebKit
  // some frames later. No event tells that a list opened: the press or the key that opens one notes where its field is.
  let opened: { select: Element; top: number; left: number } | null = null
  function noteField(event: Event) {
    const select = event.target instanceof Element ? event.target.closest(SELECT) : null
    if (!select || select.matches(':open')) return
    const { top, left } = select.getBoundingClientRect()
    opened = { select, top, left }
  }
  function inItsPlace(select: Element): boolean {
    if (opened?.select !== select) return false
    const { top, left } = select.getBoundingClientRect()
    return Math.abs(top - opened.top) < 1 && Math.abs(left - opened.left) < 1
  }
  const capture = { capture: true, passive: true }
  document.addEventListener('pointerdown', noteField, capture)
  document.addEventListener('keydown', noteField, capture)
  const stop = onOutsideScroll((event) => {
    const select = document.activeElement?.closest<HTMLSelectElement>(`${SELECT}:open`)
    if (!select || getComputedStyle(select).appearance !== 'base-select') return null
    return event.type === 'scroll' && inItsPlace(select) ? null : select
  }, select => {
    // The browser owns ::picker(select), and selects have no hidePicker(). The list is a popover, so another one that opens
    // closes it. (Safari takes its `:open` away when its appearance changes, but leaves the list on the screen.) This one is
    // the field's neighbour, so a popover around the field stays open.
    const other = document.createElement('div')
    other.popover = 'auto'
    select.after(other)
    other.showPopover()
    other.remove()
    select.focus({ preventScroll: true })
  })
  return () => {
    document.removeEventListener('pointerdown', noteField, true)
    document.removeEventListener('keydown', noteField, true)
    stop()
  }
}
